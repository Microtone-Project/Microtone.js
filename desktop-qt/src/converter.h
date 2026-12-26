// The compilers and converters, run by a Python of the app's own (item 470):
// an import, a soundfont or a folder of instruments, done by native CPython
// with numpy and libFLAC in a process of its own, instead of by Pyodide in a
// worker of the page. The scripts are the same files, from the web app's
// folder, started by its src/convert/shellrun.py; the page's side is
// src/convert/native-convert.js.
//
//   POST   /api/convert/job                  a job: { "id": … }, a folder of its
//                                            own in the app's data
//   POST   /api/convert/job/<id>?put=<name>  the body added to a file in it
//   POST   /api/convert/job/<id>?run         { script, argv }: the script run,
//                                            the answer its output as it
//                                            comes, a line at a time, and last
//                                            \x04{"exit":<code>,"crashed":…}
//   GET    /api/convert/job/<id>?get=<name>  a file of it
//   DELETE /api/convert/job/<id>             ended (and killed), its folder gone
//   POST   /api/convert/picked               { name, size, mtime } or { folder,
//                                            has: { path, size } }: what the
//                                            person picked in a file dialog,
//                                            { "id": … } to read it where it
//                                            lies, or 404
//
// An argument is a string, as it is, or names a file, for the shell to say
// where: {"job": name}, {"store": "soundfonts", "path": …} (filestore.h),
// {"picked": id}. So the page never learns or says a path of the computer's
// (a string that is one is refused).
//
// Only a script of the web app's converters runs (shellrun.py finds it by
// name in their three folders), under Python's isolated mode: nothing of a
// Python the person has is read. It runs at a low priority, one BLAS thread:
// a song may be playing.
//
// Without a Python beside the app (a build tree that has not fetched one,
// tools/stage-python.js) describe() is empty, and the page uses Pyodide.
#pragma once

#include <QHash>
#include <QJsonObject>
#include <QList>
#include <QObject>
#include <QString>
#include <QStringList>

#include <memory>

class QHttpServerRequest;
class QHttpServerResponder;
class QUrl;

namespace microtone {

class FileStore;

class Converter : public QObject {
  Q_OBJECT
 public:
  /** `webRoot`: the web app's folder, whose scripts are run; `dataDir`: the
   *  app's own data folder, where the jobs' folders go. */
  Converter(QString webRoot, const FileStore *files, const QString &dataDir, QObject *parent = nullptr);
  ~Converter() override;  // ends what runs

  static bool handles(const QUrl &url);
  void handle(const QHttpServerRequest &request, QHttpServerResponder &responder);

  /** For the page (window.__MICROTONE_NATIVE__.convert); empty: no Python. */
  QJsonObject describe() const;

  /** What a file dialog of the page's gave it (Shell, AppPage::chooseFiles). */
  void picked(const QStringList &paths);

 private:
  struct Job;

  void run(Job *job, const QHttpServerRequest &request, QHttpServerResponder &responder);
  void lookUpPicked(const QHttpServerRequest &request, QHttpServerResponder &responder) const;
  /** An argument of the page's as the script gets it. False with `why`. */
  bool argument(const Job &job, const QJsonValue &value, QString *out, QString *why) const;
  void drop(const QString &id);

  QString webRoot_;
  const FileStore *files_;
  QString jobsDir_;
  QString python_;   // the interpreter, or empty
  QString libflac_;  // the FLAC library beside it, or empty
  QJsonObject about_;
  std::unique_ptr<QHash<QString, std::shared_ptr<Job>>> jobs_;
  QStringList picked_;  // in the order they came, each once
  int next_ = 0;
};

}  // namespace microtone
