// Updates. The app asks https://microtone.cc/api/desktop/update with
// feed=cdn (the site redirects to the channel's manifest on the CDN,
// cdn.microtone.cc: server/desktop-update.js; a copy before 5.4.1 asked
// without it and was sent to GitHub), and when the site cannot answer, the
// CDN itself and then its mirror (build.microtone.cc) — a 404 from any of
// them is "no release", and stops there. The manifest has the Tauri updater's
// latest.json shape —
//
//   { "version", "notes", "pub_date", "page",
//     "platforms": { "windows-x86_64" | "windows-aarch64": { "url", "signature", "mirrors"? },
//                    "darwin-universal" | "darwin-aarch64" | "darwin-x86_64": …,
//                    "linux-x86_64-appimage" | "linux-x86_64-deb" |
//                    "linux-x86_64-rpm" | "linux-x86_64": …,
//                    and the same four of "linux-aarch64" } }
//
// — so at the switch one release can move the Tauri copies over and update
// these ("page", where a person downloads the release, and "mirrors", more
// places with the same file, tried in order when "url" fails or does not pass
// the signature check, are ours; Tauri reads past them). Nothing is downloaded until the person says so (the page's banner,
// src/ui/desktopupdates.js); a download is checked against the updater key
// (minisign.h, updatekey.h) before anything is done with it; and it is
// installed only when the app quits — "Restart now" quits it — so an update
// never takes the window from someone in the middle of a song:
//
//   Windows   the downloaded installer, run with /P (and /R to start the app
//             again); it waits for this process to be gone (its mutex)
//   macOS     the downloaded Microtone.app.tar.gz, unpacked beforehand; at
//             quit the running bundle steps aside, the new one takes its
//             place, and a small helper waits for this process to end before
//             removing the old one (and starting the new, when asked)
//   AppImage  the downloaded AppImage, copied beside the running one
//             beforehand; at quit it takes the running one's name (a rename:
//             the running copy reads on from the file it opened), and a
//             helper starts it once this process has ended, when asked
//   .deb/.rpm the downloaded package, installed by a helper once this process
//             has ended: `pkexec dpkg -i` / `pkexec rpm -U` (the system asks
//             for an administrator's password, as the Tauri build's updater
//             had it), then the app started again, when asked
//
// Only an installed copy updates: on Windows one the installer put where it
// says (its InstallLocation), on macOS an .app in a folder it may write — not
// a disk image, not a translocated copy, not a build tree; on Linux an
// AppImage in a folder it may write, or a .deb/.rpm install (the package
// marks its kind in share/microtone/package) where pkexec is. Every other
// copy — Windows' portable folder, a Mac app run from its disk image, a build
// — is still told when a newer Microtone is out, and where to get it (the
// manifest's "page"): "updatable" false, and download() refused.
//
// The page talks to it over the app's server (appserver.cpp):
//   GET  /api/desktop/updates                {state, current, version, notes, progress, error, updatable, channel}
//   POST /api/desktop/updates?check | ?download | ?install=quit | ?install=now
// state: idle, checking, none, available, downloading, ready, error.
//
// MICROTONE_UPDATE_URL=<manifest url> [<another> …] and
// MICROTONE_UPDATE_KEY=<public key> (tests: a local manifest, a key of their
// own; several addresses are asked as the compiled ones are, in order);
// MICROTONE_UPDATE_URL=none asks nothing. MICROTONE_UPDATE_TEST=run makes any copy updatable, the
// download a program run at quit as the Windows installer is (with /P, /R);
// MICROTONE_UPDATE_TEST=sudo has a .deb/.rpm install use `sudo -n` where it
// would ask pkexec (CI, where nobody types a password).
#pragma once

#include <QJsonObject>
#include <QNetworkAccessManager>
#include <QObject>
#include <QPointer>
#include <QString>

class QFile;
class QNetworkReply;

namespace microtone {

class Updater : public QObject {
  Q_OBJECT
 public:
  explicit Updater(const QString &dataDir, QObject *parent = nullptr);

  /** Can this copy replace itself? */
  bool updatable() const { return updatable_; }
  /** For the page (window.__MICROTONE_NATIVE__.updates). */
  QJsonObject describe() const;
  QJsonObject status() const;

  void check();
  void download();
  /** Install when the app quits; `restart`: start it again then. */
  void installOnQuit(bool restart);
  bool installPending() const { return installOnQuit_; }
  /** After the event loop: hand over to the installer, or put the new
   *  bundle in place. Does nothing unless installOnQuit() was asked. */
  void installNow();

  /** Is version `a` newer than `b`? (x.y.z, a -pre release before its
   *  release.) */
  static bool newer(const QString &a, const QString &b);
  /** The manifest's entries for this copy, in order of preference. */
  QStringList platformKeys() const;

 signals:
  void changed();

 private:
  void setState(const QString &state, const QString &error = {});
  /** Ask the `i`th of manifests_; the next one when it cannot answer. */
  void ask(int i);
  /** Download from the `i`th of sources_; the next one when it fails. */
  void fetch(int i);
  void verifyAndPrepare();

  QString dir_;        // <app data>/update
  QStringList manifests_;  // where to ask, in order; empty: nowhere
  QString channel_;
  QString kind_;       // installer, bundle, appimage, deb, rpm; empty: a copy that does not update itself
  QString appImage_;   // the running AppImage's file
  bool updatable_ = false;
  bool testRun_ = false;
  bool testSudo_ = false;
  QString page_;       // where a person downloads the release

  QString state_ = QStringLiteral("idle");
  QString error_;
  QString version_, notes_;
  QStringList sources_;  // the update's url, then its mirrors
  int source_ = 0;       // the one being downloaded
  QByteArray signature_;
  double progress_ = 0;
  QString file_;       // the verified download
  QString prepared_;   // macOS: the unpacked Microtone.app; AppImage: the copy beside the running one
  bool installOnQuit_ = false;
  bool restart_ = false;

  QNetworkAccessManager net_;
  QPointer<QNetworkReply> reply_;
  QFile *out_ = nullptr;
};

}  // namespace microtone
