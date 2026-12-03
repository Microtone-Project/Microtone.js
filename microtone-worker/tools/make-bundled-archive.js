#!/usr/bin/env node
// Build the soundfont the app bundles, assets/GeneralUser-GS.tsar.gz: GeneralUser
// GS as a Taud Sound Archive (TAUD_SOUND_ARCHIVE.md), made by the library's own
// converter (src/convert/sf2tsar.py; samples kept whole, 8-bit, §10) from the
// original SoundFont, then gzipped for the download.
//
//   node tools/make-bundled-archive.js [GeneralUser-GS.sf2]
//
// (from microtone-worker/; the default input is GeneralUser-GS.sf2 there, which
// git ignores). The output is deterministic: the converter's bytes are, and the
// gzip header carries no time and no OS. New…, MIDI import and Motif read it;
// the Motif demos are built from it — rebuild them (`make -B` in
// assets/demo_projects/) after a new archive, and check the golden gate.

import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { gzipSync, constants } from "node:zlib";

const APP = fileURLToPath(new URL("../", import.meta.url));
const input = resolve(process.argv[2] ?? join(APP, "GeneralUser-GS.sf2"));
const out = join(APP, "assets/GeneralUser-GS.tsar.gz");
const tmp = mkdtempSync(join(tmpdir(), "bundle-"));
try {
  const tsar = join(tmp, "GeneralUser-GS.tsar");
  execFileSync("python3", [join(APP, "src/convert/sf2tsar.py"), input, "-o", tsar,
    "--source", "GeneralUser-GS.sf2"], {
    env: { ...process.env, PYTHONPATH: join(APP, "vendor/converters"), PYTHONDONTWRITEBYTECODE: "1" },
    stdio: "inherit",
  });
  const raw = readFileSync(tsar);
  const gz = gzipSync(raw, { level: constants.Z_BEST_COMPRESSION });
  gz.writeUInt32LE(0, 4);   // MTIME: none
  gz[9] = 0xff;             // OS: unknown, so every platform writes the same bytes
  writeFileSync(out, gz);
  console.log(`${out}: ${gz.length} bytes (${raw.length} unzipped)`);
} finally {
  rmSync(tmp, { recursive: true, force: true });
}
