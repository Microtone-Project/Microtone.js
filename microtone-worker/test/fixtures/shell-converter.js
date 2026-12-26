// The desktop shell's converter (desktop-qt/src/converter.cpp) played by Node,
// for native-convert.js: the same requests, answered through a `fetch` of its
// own, the scripts run for real by this machine's python3 and
// src/convert/shellrun.py.
import { spawn } from "node:child_process";
import {
  appendFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { basename, dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const RUNNER = fileURLToPath(new URL("../../src/convert/shellrun.py", import.meta.url));

/** `picked`: paths a file dialog gave; `program(args)` the command run in
 *  place of python3 -I shellrun.py (to have it fail). */
export function makeShell({ picked = [], program = null } = {}) {
  const top = mkdtempSync(join(tmpdir(), "microtone-shell-"));
  const store = join(top, "Soundfonts");
  mkdirSync(store);
  const jobs = new Map();
  const log = [];             // every request: "POST job/1?put=in.mod"
  let next = 0;

  const answer = (body, status = 200) => new Response(body, { status });
  const argument = (job, a) => {
    if (typeof a === "string") return a;
    if ("job" in a) return join(job.dir, a.job);
    if ("picked" in a) return picked[a.picked];
    const path = join(store, a.path);
    mkdirSync(dirname(path), { recursive: true });
    return path;
  };

  async function fetch(url, { method = "GET", body = null, signal = null } = {}) {
    signal?.throwIfAborted();
    const at = new URL(url, "http://shell/");
    const names = at.pathname.replace("/api/convert/", "").split("/");
    log.push(`${method} ${names.join("/")}${decodeURIComponent(at.search)}`);
    if (names[0] === "picked") {
      const ask = JSON.parse(body);
      const i = picked.findLastIndex((p) => (ask.folder
        ? basename(p) === ask.folder && existsSync(join(p, ask.has.path)) && statSync(join(p, ask.has.path)).size === ask.has.size
        : basename(p) === ask.name && statSync(p).size === ask.size && Math.abs(statSync(p).mtimeMs - ask.mtime) < 2000));
      return i < 0 ? answer("not picked", 404) : answer(JSON.stringify({ id: i }));
    }
    if (names.length === 1) {
      const id = String(++next);
      jobs.set(id, { dir: join(top, "jobs", id), process: null });
      mkdirSync(jobs.get(id).dir, { recursive: true });
      return answer(JSON.stringify({ id }));
    }
    const job = jobs.get(names[1]);
    if (!job) return answer("no such job", 404);
    if (method === "DELETE") {
      jobs.delete(names[1]);
      if (job.process && job.process.exitCode === null && job.process.signalCode === null) {
        const gone = new Promise((r) => job.process.once("exit", r));
        job.process.kill("SIGKILL");
        await gone;
      }
      rmSync(job.dir, { recursive: true });
      return answer(null, 204);
    }
    const put = at.searchParams.get("put"), get = at.searchParams.get("get");
    if (put !== null) {
      mkdirSync(dirname(join(job.dir, put)), { recursive: true });
      appendFileSync(join(job.dir, put), new Uint8Array(await body.arrayBuffer()));
      return answer(null, 204);
    }
    if (get !== null) {
      const path = join(job.dir, get);
      return existsSync(path) ? answer(readFileSync(path)) : answer("not found", 404);
    }
    const { script, argv } = JSON.parse(body);
    const args = [script, ...argv.map((a) => argument(job, a))];
    const [exe, rest] = program ? program(args) : ["python3", ["-I", "-u", "-B", "-X", "utf8", RUNNER, ...args]];
    const child = job.process = spawn(exe, rest, { cwd: job.dir });
    return answer(new ReadableStream({
      start(out) {
        const fail = () => { try { out.error(new DOMException("stopped", "AbortError")); } catch { /* ended */ } };
        signal?.addEventListener("abort", fail, { once: true });
        const pass = (b) => { try { out.enqueue(new Uint8Array(b)); } catch { /* ended */ } };
        child.stdout.on("data", pass);
        child.stderr.on("data", pass);
        child.on("close", (code) => {
          pass(new TextEncoder().encode(`\n\x04${JSON.stringify({ exit: code ?? -1, crashed: code === null })}\n`));
          try { out.close(); } catch { /* ended */ }
        });
      },
    }));
  }

  return {
    fetch, log, store,
    jobs: () => jobs.size,
    /** Files laid on the disk ([{path, bytes}]) under `dir`; the folder. */
    lay(dir, files) {
      for (const f of files) {
        mkdirSync(dirname(join(top, dir, f.path)), { recursive: true });
        writeFileSync(join(top, dir, f.path), f.bytes);
      }
      return join(top, dir);
    },
    pick(path) { picked.push(path); },
    end() { rmSync(top, { recursive: true, force: true }); },
  };
}
