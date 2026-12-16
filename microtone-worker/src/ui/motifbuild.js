// Running a Motif build from the page. The work happens in the Motif worker
// (src/motif/motif.worker.js); this side answers its one question — the
// soundfont bank: an archive's programs read as they are (tsarbank.js, the
// bundled GeneralUser GS among them), an .sf2's built by the converter worker
// (Pyodide) — and hands back the built project's bytes.

import { buildSf2Bank } from "../convert/convert.js";
import { tsarBank, tsarSelection } from "../doc/tsarbank.js";
import { MotifError } from "../motif/lexer.js";
import { appSignature } from "../../core/format/taud-const.js";

/**
 * What one call writes (captureCall), worked out off the page. Resolves with
 * the capture, rejects with a MotifError when the program does not run.
 */
export function captureInWorker(source, offset) {
  const worker = new Worker(new URL("../motif/motif.worker.js", import.meta.url), { type: "module" });
  return new Promise((resolve, reject) => {
    worker.onmessage = (e) => {
      const m = e.data;
      worker.terminate();
      if (m.t === "captured") resolve(m.result);
      else reject(m.motif ? new MotifError(m.message, m.pos, m.trace) : new Error(m.message));
    };
    worker.onerror = (e) => { worker.terminate(); reject(new Error(e.message || "the Motif worker failed to start")); };
    worker.postMessage({ t: "capture", source, offset });
  });
}

/** What a cancelled build rejects with. */
export class MotifCancelled extends Error {
  constructor() { super("cancelled"); this.name = "MotifCancelled"; }
}

/**
 * Start a build. Returns {promise, cancel}: the promise resolves with
 * {bytes, report} (an uncompressed .taud, ready for parseTaud) and rejects
 * with a MotifError (line and column in `pos`), a MotifCancelled, or an Error.
 *
 * @param opts.resolveSoundfont  async (name) → {name, bytes} (an .sf2) or
 *        {kind: "tsar", name, arc} (an archive), or null when the person declines. `name` is the song's `soundfont`, null for the
 *        bundled GeneralUser GS.
 * @param opts.resolvePack  async (name) → Uint8Array, or null when the person
 *        declines: the instrument pack an instrument's `pack` names
 * @param opts.onProgress  (stage, fraction)
 * @param opts.onLog       (line) — print() output and the stages' own lines
 * @param opts.signature   the file's signature (default: the app's own)
 */
export function startMotifBuild(source, { resolveSoundfont, resolvePack, onProgress = null, onLog = null, steps, signature = appSignature() } = {}) {
  const worker = new Worker(new URL("../motif/motif.worker.js", import.meta.url), { type: "module" });
  let settled = false;
  let fail;
  const promise = new Promise((resolve, reject) => {
    fail = reject;
    const finish = () => { settled = true; worker.terminate(); };
    worker.onmessage = async (e) => {
      const m = e.data;
      if (settled) return;
      switch (m.t) {
        case "log": onLog?.(m.line); break;
        case "progress": onProgress?.(m.stage, m.frac); break;
        case "bank": {
          try {
            const sf2 = await resolveSoundfont(m.soundfont);
            if (settled) return;
            if (!sf2) {
              finish();
              reject(new MotifCancelled());
              return;
            }
            if (sf2.kind === "tsar") {
              const { doc } = await tsarBank(sf2.arc, tsarSelection(sf2.arc, m.selection), { bpm: m.bpm, fold: true, keepLevels: true });
              if (settled) return;
              const bank = { sampleInstImage: doc.sampleInstImage, ixmp: doc.ixmp, projSections: doc.projSections };
              worker.postMessage({ t: "bank", bank }, [bank.sampleInstImage.buffer]);
              break;
            }
            const tsii = await buildSf2Bank(sf2.bytes, m.selection, { bpm: m.bpm, onStatus: (line) => onLog?.(line) });
            if (settled) return;
            const buf = tsii.slice().buffer;
            worker.postMessage({ t: "bank", bytes: buf }, [buf]);
          } catch (err) {
            if (!settled) worker.postMessage({ t: "bankError", message: err?.message ?? String(err) });
          }
          break;
        }
        case "pack": {
          try {
            const bytes = await resolvePack(m.name);
            if (settled) return;
            if (!bytes) {
              finish();
              reject(new MotifCancelled());
              return;
            }
            const buf = bytes.slice().buffer;
            worker.postMessage({ t: "pack", bytes: buf }, [buf]);
          } catch (err) {
            if (!settled) worker.postMessage({ t: "packError", message: err?.message ?? String(err) });
          }
          break;
        }
        case "done":
          finish();
          resolve({ bytes: new Uint8Array(m.bytes), report: m.report });
          break;
        case "error":
          finish();
          reject(m.motif ? new MotifError(m.message, m.pos, m.trace) : new Error(m.message));
          break;
        default: break;
      }
    };
    worker.onerror = (e) => {
      if (settled) return;
      finish();
      reject(new Error(e.message || "the Motif worker failed to start"));
    };
  });
  worker.postMessage({ t: "build", source, steps, signature });
  return {
    promise,
    cancel() {
      if (settled) return;
      settled = true;
      worker.terminate();
      fail(new MotifCancelled());
    },
  };
}
