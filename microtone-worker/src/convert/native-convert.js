// The converters run by the desktop app's own Python (desktop-qt/src/
// converter.h): the jobs convert.worker.js runs under Pyodide, as jobSpec
// (convert-core.js) describes them, in a process of the shell's — native
// CPython with numpy and libFLAC. What comes back is what the worker posts.
//
// It never has the last word on whether a job can be done: where the shell has
// no Python, or its Python does not start, or goes down with a crash, the
// answer is null and the caller runs the job in the worker. A converter's own
// "error: …" is the answer, and is thrown as the worker's would be.
//
// Big files stay where they are. What was picked in one of the app's dialogs
// the shell knows by its path, and an archive of the library by its place in
// the store: those are named to it. Anything else is sent, in slices. An
// archive a job makes goes straight into the store.

import { jobSpec, progressOf, progressStepOf } from "./convert-core.js";

const SHELL = globalThis.__MICROTONE_NATIVE__?.convert?.api ?? null;

/** The shell takes 2 GiB a request, and holds each while it writes it. */
const SLICE = 64 << 20;
/** Files of a folder sent at a time, when the folder has to be. */
const AT_ONCE = 4;

/** The job cannot be done by the shell; the worker may still do it. */
class Unable extends Error {}

/**
 * The shell's converter at `api` (null: none), called through `fetch`.
 * `run(m, {onStatus, onProgress, signal})` does the job `m` — a message as
 * convert.worker.js takes it, with a File or a view where that has an
 * ArrayBuffer — and resolves with what the worker's "done" carries ({bytes},
 * {bytes, programs} or {parts}), or null when the worker should do it. Of its
 * own `m` may have
 *   store       (tsar, sfz) the soundfont store takes the archive, under
 *               converting/, and the part comes back as {name, stored}
 *   tsar.place  {store, path}: the archive is that file of the store
 */
export function shellConverter(api, fetch) {
  let there = api !== null;

  async function ask(path, init, what) {
    let res;
    try {
      res = await fetch(`${api}/${path}`, init);
    } catch (e) {
      if (e?.name === "AbortError") throw e;
      throw new Unable(`${what}: ${e?.message ?? e}`);
    }
    if (!res.ok) throw new Unable(`${what}: ${res.status} ${await res.text().catch(() => "")}`);
    return res;
  }

  /** What was picked, as an argument, or null when the shell does not know it. */
  async function picked(what, signal) {
    try {
      const res = await fetch(`${api}/picked`, { method: "POST", body: JSON.stringify(what), signal });
      return res.ok ? { picked: (await res.json()).id } : null;
    } catch (e) {
      if (e?.name === "AbortError") throw e;
      return null;
    }
  }

  async function send(id, name, data, signal) {
    const blob = data instanceof Blob ? data : new Blob([data]);
    for (let at = 0; at === 0 || at < blob.size; at += SLICE) {
      await ask(`job/${id}?put=${encodeURIComponent(name)}`,
        { method: "POST", body: blob.slice(at, at + SLICE), signal }, `sending ${name}`);
    }
  }

  /** Every file the job reads, in place: its path in the job → the argument
   *  that names it to the shell, for those that are not in the job's folder. */
  async function place(id, m, spec, signal) {
    const at = new Map();
    for (const { path, bytes } of spec.inputs) {
      const known = bytes instanceof File
        ? await picked({ name: bytes.name, size: bytes.size, mtime: bytes.lastModified }, signal) : null;
      if (known) at.set(path, known);
      else await send(id, path.slice(1), bytes, signal);
    }
    if (m.t === "sfz") {
      const inside = (path) => path.slice(m.root.length + 1);
      const one = m.files.find((f) => f.file.size > 0) ?? m.files[0];
      const known = m.root && one
        ? await picked({ folder: m.root, has: { path: inside(one.path), size: one.file.size } }, signal) : null;
      if (known) at.set(`/sfz/${m.root}`, known);
      else {
        const rest = [...m.files];
        await Promise.all(Array.from({ length: AT_ONCE }, async () => {
          for (let f; (f = rest.pop());) await send(id, `sfz/${f.path}`, f.file, signal);
        }));
      }
    } else if (spec.mount) {
      for (const { name, data } of spec.mount.blobs) {
        const path = `${spec.mount.path}/${name}`;
        const known = m.tsar?.place
          ?? (data instanceof File ? await picked({ name: data.name, size: data.size, mtime: data.lastModified }, signal) : null);
        if (known) at.set(path, known);
        else await send(id, path.slice(1), data ?? await m.tsar.fetchBlob(), signal);
      }
    }
    return at;
  }

  /** The script run; its lines go to `line` as they come. */
  async function script(id, body, line, signal) {
    const res = await ask(`job/${id}?run`, { method: "POST", body: JSON.stringify(body), signal }, "starting Python");
    let ready = false, error = null, end = null, left = "";
    const take = (text) => {
      if (text.startsWith("\x01")) {
        const word = JSON.parse(text.slice(1));
        if (word.ready) ready = true;
        if (word.error) error = word.error;
      } else if (text.startsWith("\x04")) end = JSON.parse(text.slice(1));
      else if (text.trim() !== "") line(text);
    };
    const reader = res.body.pipeThrough(new TextDecoderStream()).getReader();
    for (;;) {
      let part;
      try {
        part = await reader.read();
      } catch (e) {
        if (e?.name === "AbortError") throw e;
        throw new Unable(`Python's output broke off: ${e?.message ?? e}`);
      }
      if (part.done) break;
      const lines = (left + part.value).split(/\r?\n/);
      left = lines.pop();
      lines.forEach(take);
    }
    if (left) take(left);
    if (!ready) {
      there = false;   // nor will it for the next job
      throw new Unable("Python did not start");
    }
    if (error !== null) throw new Error(error);
    if (!end || end.crashed || end.exit !== 0) throw new Unable(`Python ended early (${JSON.stringify(end)})`);
  }

  async function read(id, name, signal) {
    const res = await ask(`job/${id}?get=${encodeURIComponent(name.slice(1))}`, { signal }, `reading ${name}`);
    return res.arrayBuffer();
  }

  async function run(m, { onStatus = null, onProgress = null, signal = null } = {}) {
    if (!there) return null;
    const { store = false, ...message } = m;
    const spec = jobSpec(message);
    if (message.t === "tsar" || message.t === "sfz") onProgress?.(0, { step: "start" });
    let id = null;
    try {
      id = (await (await ask("job", { method: "POST", signal }, "a folder for the job")).json()).id;
      onStatus?.(spec.label);
      const at = await place(id, message, spec, signal);
      const stored = store ? `converting/${m.name}.tsar` : null;
      if (stored) at.set("/out.tsar", { store: "soundfonts", path: stored });
      const argv = spec.argv.map((a) => at.get(a) ?? (a.startsWith("/") ? { job: a.slice(1) } : a));
      await script(id, { script: spec.script, argv }, (line) => {
        const value = progressOf(line);
        if (value === null) onStatus?.(line);
        else onProgress?.(value, progressStepOf(line));
      }, signal);
      if (stored) return { parts: [{ name: m.name, stored }] };
      if (spec.result === "archive") return { parts: [{ name: m.name, bytes: await read(id, "/out.tsar", signal) }] };
      const bytes = await read(id, spec.output, signal);
      if (spec.result !== "song") return { bytes };
      return { bytes, programs: JSON.parse(new TextDecoder().decode(await read(id, spec.programs, signal))).programs };
    } catch (e) {
      if (!(e instanceof Unable)) throw e;
      console.warn("the app's own Python did not do it; converting in the page:", e.message);
      return null;
    } finally {
      // Ends the process if it still runs (a cancelled job's), and its folder.
      // Waited for: what a job leaves half written can only go after it.
      if (id !== null) await fetch(`${api}/job/${id}`, { method: "DELETE" }).catch(() => {});
    }
  }

  return { run };
}

/** The shell's converter of this page. */
export const { run: runInShell } = shellConverter(SHELL, (...a) => globalThis.fetch(...a));
