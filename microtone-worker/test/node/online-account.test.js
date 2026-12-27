// Deleting an online account (server/online/account.js), against a real SQLite
// loaded from migrations/ and an in-memory R2 — test/fixtures/online-env.js.
import { test } from "node:test";
import assert from "node:assert/strict";
import { onlineEnv, browser, taudBytes, sketchBytes } from "../fixtures/online-env.js";
import { handle } from "../../server/online/router.js";
import { RETURN_URL, s256 } from "../../server/online/desktop.js";

const API = "/api/online";
const upload = (b, name, bytes = name.endsWith(".mtsk") ? sketchBytes() : taudBytes()) =>
  b.fetch(`${API}/projects?name=${encodeURIComponent(name)}`, { method: "POST", body: bytes });
const names = async (b) => (await (await b.fetch(`${API}/projects`)).json()).projects.map((p) => p.name);
const goodbye = (b, init = {}) => b.fetch(`${API}/account`, { method: "DELETE", ...init });
const count = (env, table) => env.sqlite.prepare(`SELECT COUNT(*) AS n FROM ${table}`).get().n;

async function signedIn(env, name = "alice") {
  const b = browser(env);
  assert.equal((await b.signIn(name)).status, 200);
  return b;
}

test("everything goes: files, names, every sign-in, the account — and nobody else's", async () => {
  const env = onlineEnv();
  const phone = await signedIn(env), desk = await signedIn(env);
  const bob = await signedIn(env, "bob");
  assert.equal((await upload(phone, "a.taud")).status, 201);
  assert.equal((await upload(phone, "b.mtsk")).status, 201);
  assert.equal((await upload(bob, "his.taud")).status, 201);
  // A desktop sign-in half-way through, and a file no row knows of any more.
  await desk.fetch(`${API}/auth/desktop?challenge=${await s256("v".repeat(43))}&state=${"s".repeat(16)}`);
  const { id } = env.sqlite.prepare("SELECT id FROM users WHERE display_name LIKE 'alice%'").get();
  await env.ONLINE_BUCKET.put(`${id}/p_leftover`, taudBytes());
  assert.equal(count(env, "desktop_codes"), 1);
  assert.equal(env.ONLINE_BUCKET.objects.size, 4);

  const res = await goodbye(phone);
  assert.equal(res.status, 204);
  assert.equal(phone.jar.size, 0, "this browser is signed out");
  assert.equal((await desk.fetch(`${API}/projects`)).status, 401, "and so is every other");
  assert.deepEqual([count(env, "users"), count(env, "sessions"), count(env, "projects"), count(env, "desktop_codes")], [1, 1, 1, 0]);
  assert.deepEqual(await names(bob), ["his.taud"]);
  assert.equal(env.ONLINE_BUCKET.objects.size, 1);

  // The same SceneID again is a new account, with nothing in it.
  const again = await signedIn(env);
  assert.deepEqual(await names(again), []);
  assert.notEqual(env.sqlite.prepare("SELECT id FROM users WHERE display_name LIKE 'alice%'").get().id, id);
});

test("every table that names a user empties with the account", () => {
  const { sqlite } = onlineEnv();
  const tables = sqlite.prepare("SELECT name FROM sqlite_master WHERE type = 'table'").all().map((t) => t.name);
  const naming = tables.filter((t) => sqlite.prepare(`SELECT name FROM pragma_table_info('${t}')`).all().some((c) => c.name === "user_id"));
  assert.deepEqual(naming.sort(), ["desktop_codes", "projects", "sessions"]);
  for (const t of naming) {
    const to = sqlite.prepare(`SELECT "table", on_delete FROM pragma_foreign_key_list('${t}')`).all();
    assert.ok(to.some((f) => f.table === "users" && f.on_delete === "CASCADE"), t);
  }
});

test("more files than one listing holds", async () => {
  const env = onlineEnv();
  const b = await signedIn(env);
  env.ONLINE_BUCKET.pageSize = 2;
  for (let i = 0; i < 7; i++) await upload(b, `s${i}.mtsk`);
  assert.equal((await goodbye(b)).status, 204);
  assert.equal(env.ONLINE_BUCKET.objects.size, 0);
});

test("files that cannot be deleted keep the account, so that it can be asked again", async (t) => {
  t.mock.method(console, "error", () => {});
  const env = onlineEnv();
  const b = await signedIn(env);
  await upload(b, "a.taud");
  env.ONLINE_BUCKET.failNextDelete = true;
  assert.equal((await goodbye(b)).status, 500);
  assert.deepEqual(await names(b), ["a.taud"]);
  assert.equal((await goodbye(b)).status, 204);
  assert.deepEqual([count(env, "users"), env.ONLINE_BUCKET.objects.size], [0, 0]);
});

test("a save on its way while the account goes leaves no file behind", async () => {
  for (const kind of ["new", "over", "over anything"]) {
    const env = onlineEnv();
    const phone = await signedIn(env), desk = await signedIn(env);
    const { project } = await (await upload(desk, "a.taud")).json();
    // The bucket takes the bytes only once the account has gone.
    const put = env.ONLINE_BUCKET.put.bind(env.ONLINE_BUCKET);
    let held = 0;
    env.ONLINE_BUCKET.put = async (...args) => {
      held++;
      assert.equal((await goodbye(phone)).status, 204);
      return put(...args);
    };
    const res = kind === "new" ? await upload(desk, "b.taud") : await desk.fetch(`${API}/projects/${project.id}`, {
      method: "PUT", body: taudBytes(64, 1), headers: { "if-match": kind === "over" ? `"${project.etag}"` : "*" },
    });
    assert.equal(held, 1, kind);
    assert.ok([401, 404, 412].includes(res.status), `${kind}: ${res.status}`);
    assert.equal(env.ONLINE_BUCKET.objects.size, 0, kind);
  }
});

test("only for the person themselves, and only by asking for exactly this", async () => {
  const env = onlineEnv();
  const b = await signedIn(env);
  await upload(b, "a.taud");
  assert.equal((await goodbye(browser(env))).status, 401);
  assert.equal((await goodbye(b, { headers: { "sec-fetch-site": "cross-site" } })).status, 403);
  assert.equal((await b.fetch(`${API}/account`)).status, 405);
  assert.equal((await b.fetch(`${API}/account`, { method: "POST" })).status, 405);
  assert.deepEqual(await names(b), ["a.taud"]);
});

test("a session extended by the very same request does not come back as a cookie", async () => {
  const env = onlineEnv();
  const b = await signedIn(env);
  env.sqlite.exec(`UPDATE sessions SET expires_at = expires_at - ${3 * 24 * 3600 * 1000}`);
  const res = await goodbye(b);
  assert.equal(res.headers.getSetCookie().length, 1);
  assert.equal(b.jar.size, 0);
});

test("the desktop app's bearer token deletes the account just the same", async () => {
  const env = onlineEnv();
  const b = await signedIn(env);
  await upload(b, "a.taud");
  const verifier = "v".repeat(43);
  const page = await (await b.fetch(`${API}/auth/desktop?challenge=${await s256(verifier)}&state=${"s".repeat(16)}`)).text();
  const code = new RegExp(`${RETURN_URL.replace(/[.:/]/g, "\\$&")}\\?code=([\\w-]+)`).exec(page)[1];
  const bare = (path, init) => handle(new Request(`http://localhost:8788${API}${path}`, init), env);
  const { token } = await (await bare("/auth/token", { method: "POST", body: JSON.stringify({ code, verifier }) })).json();
  const headers = { authorization: `Bearer ${token}` };
  assert.equal((await bare("/account", { method: "DELETE", headers })).status, 204);
  assert.equal((await bare("/projects", { headers })).status, 401);
  assert.deepEqual([count(env, "users"), env.ONLINE_BUCKET.objects.size], [0, 0]);
});
