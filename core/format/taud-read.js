// Reading a Taud file in an app: parseTaud with its big sections unpacked by
// the platform's own code where there is any (native-codec.js) and the page
// left free meanwhile. The player library, the workers and the tools use
// parseTaud itself, which is synchronous and the same but for the wait.

import { decomp } from "./compress.js";
import { unpackNative } from "./native-codec.js";
import { parseTaudWith } from "./taud-parse.js";

/** What parseTaud returns, or its error. `file` must not change meanwhile. */
export function readTaud(file) {
  return parseTaudWith(file, async (sections) => {
    const native = await Promise.all(sections.map((s) => unpackNative(s.bytes, s.atLeast)));
    // In file order: of several damaged sections the first is the one named.
    return sections.map((s, i) => native[i] ?? decomp(s.bytes, s.atLeast));
  });
}
