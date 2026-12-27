// Online projects — deleting an account: DELETE /api/online/account.
//
// Everything this server holds about the person goes, for good: their projects
// and sketches, the names of them, every sign-in on every device, and the row
// that ties a SceneID to all that. The SceneID itself is scene.org's and stays;
// signing in with it again starts a new, empty account.
//
// The order matters, because D1 and R2 share no transaction. The FILES go
// first. If that fails, the account is still there and the person can ask
// again. The other way round, a failure would leave files on the server that
// belong to nobody, and that nobody could ask us to delete. They are found by
// their prefix in the bucket rather than by the rows, so that whatever a dead
// upload left behind goes too.
//
// Then the account's one row goes, and the database takes the rest with it:
// every table that names a user does so with ON DELETE CASCADE (a test holds
// new ones to that). A save from another device may land in between; so the
// files are looked for once more, and one that lands later still finds its row
// gone and takes its own file back (projects.js).

import { signedOut } from "./auth.js";

export async function deleteAccount({ env, user }) {
  await deleteFiles(env, user.id);
  await env.ONLINE_DB.prepare(`DELETE FROM users WHERE id = ?1`).bind(user.id).run();
  try {
    await deleteFiles(env, user.id);
  } catch (err) {
    console.error("online: second sweep of a deleted account", err);
  }
  user.setCookie = null; // or the router would hand a just-extended session back
  return signedOut();
}

/** Every object under an account's prefix. The slash is part of it: no id
 *  can be the beginning of another's prefix. */
async function deleteFiles(env, userId) {
  const prefix = `${userId}/`;
  for (;;) {
    // From the start each time: what a listing found is gone by the next.
    const { objects, truncated } = await env.ONLINE_BUCKET.list({ prefix });
    if (objects.length > 0) await env.ONLINE_BUCKET.delete(objects.map((o) => o.key));
    if (!truncated || objects.length === 0) return;
  }
}
