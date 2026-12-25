// Minimal modal helper over <dialog>. Builds a form-style dialog from field
// specs and resolves with the values (or null on cancel); `showNotice` is its
// one-button sibling for something the person only has to read.

import { actionRow } from "./actions.js";
import { mapSpinner } from "./spinner.js";
import { t } from "../i18n.js";

/** A field's `enabledWhen`/`shownWhen` condition on the other field's value:
 *  `is` (a value, or a list of values it may be), else `not` (likewise). */
function holds(on, v) {
  const among = (w) => (Array.isArray(w) ? w.includes(v) : v === w);
  return on.is !== undefined ? among(on.is) : !among(on.not);
}

/**
 * `preview: (values) => { text, ok?, warn? }` is a line under the fields for what they
 * come to TOGETHER — the command two boxes make — read again at every change.
 * `ok: false` says the values cannot be used as they stand: Proceed waits, and
 * the text says why. `warn` is a sentence under it, in the warning colour, for
 * what proceeding would change that nobody asked for. A field's own readout is
 * its `ann` or its `hint`.
 */
export function showModal({ title, fields = [], okLabel = "OK", body = null, preview = null }) {
  return new Promise((resolve) => {
    const dlg = document.createElement("dialog");
    // `modal-text` caps the width: these dialogs are title + prose + fields, and
    // a <dialog> otherwise grows to fit its longest line — the format-upgrade
    // explanation would run the width of the screen. Dialogs with their own
    // layout (the panner, the export picker, New Project) build their own
    // element and set their own width.
    dlg.className = "modal modal-text";
    const h = document.createElement("h3");
    h.textContent = title;
    dlg.appendChild(h);
    if (body) {
      const p = document.createElement("p");
      p.className = "dim";
      p.textContent = body;
      dlg.appendChild(p);
    }
    // One container for every field, so the controls can share a column: with
    // each label its own block, a select landed wherever its label happened to
    // end and the dialog read as a ragged list of sentences. Scoped to the
    // fields THIS helper builds — the panner and the export picker append
    // `.modal-field` labels to layouts of their own.
    const form = document.createElement("div");
    form.className = "modal-form";
    const inputs = {};
    const deps = [];
    const shows = [];
    const mapped = new Set();
    for (const f of fields) {
      const label = document.createElement("label");
      label.className = "modal-field";
      // The caption is its own element rather than a bare text node: it is what
      // gives the control column something to measure against, and on a
      // checkbox it is what sits AFTER the box.
      const caption = document.createElement("span");
      caption.className = "modal-label";
      caption.textContent = f.label ?? "";
      let input;
      if (f.type === "select") {
        input = document.createElement("select");
        for (const opt of f.options) {
          const o = document.createElement("option");
          o.value = opt.value;
          o.textContent = opt.label;
          input.appendChild(o);
        }
        if (f.value !== undefined) input.value = f.value;
      } else if (f.type === "checkbox") {
        input = document.createElement("input");
        input.type = "checkbox";
        input.checked = !!f.value; // resolves as a boolean, not a string
        label.classList.add("modal-check");
      } else {
        input = document.createElement("input");
        input.type = f.type ?? "text";
        if (f.value !== undefined) input.value = f.value;
        if (f.min !== undefined) input.min = f.min;
        if (f.max !== undefined) input.max = f.max;
        if (f.placeholder) input.placeholder = f.placeholder;
        // `map`: a spinner mapping (spinmaps.js) — the box shows the value in
        // its own units and the dialog resolves the STORED value it settled on.
        if (f.map) { mapSpinner(input, f.map, f.value ?? 0); mapped.add(f.name); }
      }
      input.name = f.name;
      inputs[f.name] = input;
      // A checkbox leads with its box, so a column of options can be scanned
      // and hit down one edge; everything else leads with its caption.
      if (f.type === "checkbox") label.append(input, caption);
      else label.append(caption, input);
      // `ann: (value) => string` is a live readout beside the control — what
      // the number in it means in another unit (the cents a step count is).
      // It reads the value being typed as the field will read it.
      if (f.ann) {
        const ann = document.createElement("span");
        ann.className = "modal-ann dim";
        const current = () => {
          if (!f.map) return input.value;
          const typed = f.map.fromDisplay(input.value);
          return Number.isFinite(typed) ? typed : input.rawValue;
        };
        const sync = () => { ann.textContent = f.ann(current()); };
        sync();
        input.addEventListener("input", sync);
        input.addEventListener("change", sync);
        label.append(ann);
      }
      form.appendChild(label);
      // `shownWhen: {field, is?, not?}` is enabledWhen's stronger twin: the
      // field (and its hint) is not there at all while the other field's
      // answer makes it meaningless — two fields that one replaces.
      const show = f.shownWhen ? { label, hint: null, on: f.shownWhen } : null;
      if (show) shows.push(show);
      // `enabledWhen: {field, is?, not?}` greys a control out while another
      // field's answer makes it meaningless — pitch glissando quantises onto
      // the notation's grid, so there is nothing left for a dither to round.
      // A disabled control still RESOLVES (its value is simply ignored by the
      // caller), so nothing downstream has to learn about the dependency.
      if (f.enabledWhen) deps.push({ label, input, on: f.enabledWhen });
      // `hint` is the explanation that used to be crammed into the label in
      // brackets. Under the field and dimmed, it can be a whole sentence
      // without pushing the control off to the right or drowning the name of
      // the setting in it.
      //
      // `hints` is the same place, keyed by the field's OWN value: a select
      // whose options each need a sentence describes the chosen one here
      // rather than carrying the sentence in the option text, which would set
      // the width of the closed dropdown to the longest of them.
      //
      // `hint` as a FUNCTION `(rawValue) => string` is the numeric-field twin
      // of `hints`: a live preview computed from whatever is currently typed
      // (a spinner's "repeat this many times" wants to say what length that
      // produces), recomputed on every keystroke the same way `hints` is.
      if (f.hint || f.hints) {
        const hint = document.createElement("p");
        hint.className = "modal-hint";
        const text = () => {
          if (f.hints) return f.hints[input.value] ?? (typeof f.hint === "function" ? f.hint(input.value) : f.hint) ?? "";
          return typeof f.hint === "function" ? f.hint(input.value) : f.hint;
        };
        hint.textContent = text();
        form.appendChild(hint);
        if (show) show.hint = hint;
        if (f.hints || typeof f.hint === "function") {
          const sync = () => { hint.textContent = text(); };
          input.addEventListener("change", sync);
          input.addEventListener("input", sync);
        }
      }
    }
    for (const d of deps) {
      const src = inputs[d.on.field];
      if (!src) continue;
      const sync = () => {
        const v = src.type === "checkbox" ? src.checked : src.value;
        const on = holds(d.on, v);
        d.input.disabled = !on;
        d.label.classList.toggle("modal-disabled", !on);
      };
      src.addEventListener("change", sync);
      sync();
    }
    for (const d of shows) {
      const src = inputs[d.on.field];
      if (!src) continue;
      const sync = () => {
        const v = src.type === "checkbox" ? src.checked : src.value;
        const on = holds(d.on, v);
        d.label.hidden = !on;
        if (d.hint) d.hint.hidden = !on;
      };
      src.addEventListener("change", sync);
      sync();
    }
    dlg.appendChild(form);
    const readValues = () => {
      const values = {};
      for (const [name, input] of Object.entries(inputs)) {
        values[name] = input.type === "checkbox" ? input.checked
          : mapped.has(name) ? input.rawValue : input.value;
      }
      return values;
    };
    const { row, proceed: ok, cancel } = actionRow({ cancel: true, proceed: okLabel });
    if (preview) {
      const line = document.createElement("p");
      line.className = "modal-preview";
      const sync = () => {
        const { text, ok: usable = true, warn = "" } = preview(readValues());
        line.textContent = text;
        if (warn) {
          const w = document.createElement("span");
          w.className = "modal-warn";
          w.textContent = warn;
          line.append("\n", w);
        }
        line.classList.toggle("dim", !usable);
        ok.disabled = !usable;
      };
      sync();
      form.addEventListener("input", sync);
      form.addEventListener("change", sync);
      dlg.appendChild(line);
    }
    dlg.appendChild(row);
    document.body.appendChild(dlg);

    const finish = (result) => {
      dlg.close();
      dlg.remove();
      resolve(result);
    };
    ok.addEventListener("click", (e) => {
      e.preventDefault();
      finish(readValues());
    });
    cancel.addEventListener("click", (e) => { e.preventDefault(); finish(null); });
    dlg.addEventListener("cancel", () => finish(null));
    dlg.addEventListener("keydown", (e) => {
      e.stopPropagation(); // don't leak piano/transport keys while a modal is up
      if (e.key === "Enter" && e.target.tagName !== "BUTTON") { e.preventDefault(); ok.click(); }
    });
    dlg.showModal();
    // The first field that is THERE: one a `shownWhen` has taken away cannot
    // hold the caret.
    const firstAt = fields.findIndex((f) => !inputs[f.name]?.closest(".modal-field")?.hidden);
    const first = firstAt >= 0 ? inputs[fields[firstAt].name] : null;
    if (first) first.focus();
    // `select: true` on the first field: its text starts selected, to be typed over
    if (first && fields[firstAt]?.select) first.select?.();
  });
}

/**
 * A notice: a title, optionally a sentence, and ONE button that closes it —
 * "that name is taken", "the import failed". Nothing to commit and nothing to
 * abandon, so it has neither Cancel nor a Proceed (actions.js, `dismiss`).
 * Resolves once it is closed, by the button, Enter or Esc.
 */
export function showNotice({ title, body = null, okLabel = "OK", clickAnywhere = false, className = "" }) {
  return new Promise((resolve) => {
    const dlg = document.createElement("dialog");
    dlg.className = `modal modal-text ${className}`.trim();
    if (title != null) {
      const h = document.createElement("h3");
      h.textContent = title;
      dlg.appendChild(h);
    }
    if (body instanceof Node) {
      dlg.appendChild(body);         // a notice laid out by its caller (an archive's provenance)
    } else if (body) {
      const p = document.createElement("p");
      // Under a heading the body is its gloss, dim; alone it is the message.
      if (title != null) p.className = "dim";
      p.textContent = body;
      dlg.appendChild(p);
    }
    const { row, dismiss } = actionRow({ dismiss: okLabel });
    dlg.appendChild(row);
    document.body.appendChild(dlg);
    const finish = () => { dlg.close(); dlg.remove(); resolve(); };
    dismiss.addEventListener("click", (e) => { e.preventDefault(); finish(); });
    dlg.addEventListener("cancel", (e) => { e.preventDefault(); finish(); });
    // `clickAnywhere`: a notice with nothing in it to act on (the format 3
    // conversion) also goes at a click on it or on the backdrop around it —
    // a modal dialog's backdrop clicks arrive with the dialog as their target.
    if (clickAnywhere) dlg.addEventListener("click", () => finish());
    dlg.addEventListener("keydown", (e) => e.stopPropagation());
    dlg.showModal();
    dismiss.focus();
  });
}

/**
 * The app's `alert()`: `message` in a notice with one OK, resolved when it is
 * dismissed. Never `window.alert()` — it stops the page (the audio's main
 * thread with it) for something nobody has to answer, and after a few a
 * browser offers to suppress the page's dialogs, which would silence every
 * later message. Nothing waits for it unless it awaits the promise.
 */
export function showAlert(message) {
  return showNotice({ title: null, body: String(message), okLabel: t("common.ok"), className: "modal-alert" });
}

/**
 * The app's `confirm()`: `message` with Cancel (Esc) and Proceed (Enter, and
 * focused, as the browser's own OK is), resolved true for Proceed. Never
 * `window.confirm()`, for showAlert's reasons — and a suppressed confirm reads
 * as "no", which once silently cancelled whatever asked. `okLabel` names the
 * action where there is a word for it ("Delete"); OK otherwise.
 */
export function showConfirm(message, { okLabel = null } = {}) {
  return new Promise((resolve) => {
    const dlg = document.createElement("dialog");
    dlg.className = "modal modal-text modal-confirm";
    const p = document.createElement("p");
    p.textContent = String(message);
    dlg.appendChild(p);
    const { row, proceed, cancel } = actionRow({ cancel: true, proceed: okLabel ?? t("common.ok") });
    dlg.appendChild(row);
    document.body.appendChild(dlg);
    const finish = (yes) => { dlg.close(); dlg.remove(); resolve(yes); };
    proceed.addEventListener("click", (e) => { e.preventDefault(); finish(true); });
    cancel.addEventListener("click", (e) => { e.preventDefault(); finish(false); });
    dlg.addEventListener("cancel", (e) => { e.preventDefault(); finish(false); });
    dlg.addEventListener("keydown", (e) => e.stopPropagation()); // no piano/transport keys underneath
    dlg.showModal();
    proceed.focus();
  });
}

/**
 * A dialog scrolls only while it has to. Chromium (the desktop shell's engine)
 * cannot hit-test through an ancestor's ROUNDED clip, so a list or text box
 * inside a scrolling dialog — the browser makes every modal <dialog>
 * `overflow: auto`, and ours have rounded corners — never saw the pointer: its
 * overlay scrollbar stayed thin, faded early and would not widen. So `.modal`
 * is `overflow: visible` (microtone.css), and this watch puts `modal-scrolls`
 * (back to `overflow: auto`) on an open dialog while its content is taller or
 * wider than the dialog may be — a long form on a small window still scrolls.
 * Installed once, when this module first loads in a page.
 */
function watchModalOverflow() {
  const open = new Set();
  const check = () => {
    for (const d of open) {
      if (!d.open || !d.isConnected) { open.delete(d); continue; }
      const over = d.scrollHeight > d.clientHeight + 1 || d.scrollWidth > d.clientWidth + 1;
      if (d.classList.contains("modal-scrolls") !== over) d.classList.toggle("modal-scrolls", over);
    }
  };
  const sizes = new ResizeObserver(check);
  // A dialog's box stops growing at its max-height while its content goes on,
  // so watch the content too; and a dialog that rebuilds its body brings new
  // children to watch.
  const children = new MutationObserver((records) => {
    for (const r of records) for (const n of r.addedNodes) if (n.nodeType === 1) sizes.observe(n);
    check();
  });
  const track = (d) => {
    if (!d.matches?.("dialog.modal") || !d.open || open.has(d)) return;
    open.add(d);
    sizes.observe(d);
    for (const c of d.children) sizes.observe(c);
    children.observe(d, { childList: true });
  };
  new MutationObserver((records) => {
    for (const r of records) {
      if (r.type === "attributes") track(r.target);
      else for (const n of r.addedNodes) if (n.nodeType === 1) { track(n); n.querySelectorAll?.("dialog.modal[open]").forEach(track); }
    }
  }).observe(document.documentElement, { subtree: true, childList: true, attributes: true, attributeFilter: ["open"] });
  document.querySelectorAll("dialog.modal[open]").forEach(track);
}

if (typeof document !== "undefined" && typeof ResizeObserver !== "undefined") watchModalOverflow();
