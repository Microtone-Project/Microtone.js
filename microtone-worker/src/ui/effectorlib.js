// The effector library: the ones a person keeps (item 512), a `.taudfx` file
// each, beside the keymaps and the instrument packs (storage/opfs.js). Like
// theirs, nothing here is part of a document or undoable.

import * as opfs from "../storage/opfs.js";
import { sanitiseName } from "../audio/stem-export.js";
import { buildEffectorFile, parseEffectorFile, EFFECTOR_EXT } from "../doc/effectors.js";

export const effectorFileName = (name) => sanitiseName(name, "effector") + EFFECTOR_EXT;

export class EffectorLibrary {
  constructor() {
    /** File name → effector. */
    this.items = new Map();
    this._read = null;
  }

  /** Read once; a file that is no effector is left out, and left alone. */
  load() {
    return (this._read ??= (async () => {
      if (!(await opfs.available())) return;
      for (const file of await opfs.listEffectors()) {
        try {
          const fx = parseEffectorFile(await opfs.readEffector(file));
          if (fx) this.items.set(file, fx);
        } catch { /* unreadable: skipped */ }
      }
    })());
  }

  has(name) { return this.items.has(effectorFileName(name)); }

  async save(fx) {
    const file = effectorFileName(fx.name);
    this.items.set(file, structuredClone(fx));
    if (await opfs.available()) await opfs.writeEffector(file, buildEffectorFile(fx));
    return file;
  }

  async remove(file) {
    this.items.delete(file);
    if (await opfs.available()) await opfs.removeEffector(file);
  }

  /** By name. */
  entries() { return [...this.items].sort(([, a], [, b]) => a.name.localeCompare(b.name)); }
}
