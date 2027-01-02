// The articulation library: the ones a person keeps (item 512), a `.taudfx` file
// each, beside the keymaps and the instrument packs (storage/opfs.js). Like
// theirs, nothing here is part of a document or undoable.

import * as opfs from "../storage/opfs.js";
import { sanitiseName } from "../audio/stem-export.js";
import { buildArticulationFile, parseArticulationFile, ARTICULATION_EXT } from "../doc/articulations.js";

export const articulationFileName = (name) => sanitiseName(name, "articulation") + ARTICULATION_EXT;

export class ArticulationLibrary {
  constructor() {
    /** File name → articulation. */
    this.items = new Map();
    this._read = null;
  }

  /** Read once; a file that is no articulation is left out, and left alone. */
  load() {
    return (this._read ??= (async () => {
      if (!(await opfs.available())) return;
      for (const file of await opfs.listArticulations()) {
        try {
          const fx = parseArticulationFile(await opfs.readArticulation(file));
          if (fx) this.items.set(file, fx);
        } catch { /* unreadable: skipped */ }
      }
    })());
  }

  has(name) { return this.items.has(articulationFileName(name)); }

  async save(fx) {
    const file = articulationFileName(fx.name);
    this.items.set(file, structuredClone(fx));
    if (await opfs.available()) await opfs.writeArticulation(file, buildArticulationFile(fx));
    return file;
  }

  async remove(file) {
    this.items.delete(file);
    if (await opfs.available()) await opfs.removeArticulation(file);
  }

  /** By name. */
  entries() { return [...this.items].sort(([, a], [, b]) => a.name.localeCompare(b.name)); }
}
