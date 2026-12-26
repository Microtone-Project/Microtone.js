#include "converter.h"

#include <QCoreApplication>
#include <QDateTime>
#include <QDir>
#include <QFile>
#include <QFileInfo>
#include <QHttpHeaders>
#include <QHttpServerRequest>
#include <QHttpServerResponder>
#include <QJsonArray>
#include <QJsonDocument>
#include <QProcess>
#include <QProcessEnvironment>
#include <QRegularExpression>
#include <QTimer>
#include <QUrl>
#include <QUrlQuery>

#ifdef Q_OS_WIN
#include <qt_windows.h>
#else
#include <unistd.h>
#endif
#ifdef Q_OS_LINUX
#include <signal.h>
#include <sys/prctl.h>
#endif

#include "appserver.h"
#include "filestore.h"

namespace microtone {

namespace {

using Status = QHttpServerResponder::StatusCode;
using Method = QHttpServerRequest::Method;

constexpr QLatin1StringView kPrefix("/api/convert/");
constexpr QLatin1StringView kJob("job");

/** The files of a job are the page's to name, in its folder and no deeper
 *  than a folder of samples goes. */
bool jobFileName(const QString &name) {
  if (name.isEmpty() || name.size() > 1000) return false;
  for (const QString &part : name.split(u'/')) {
    if (part.isEmpty() || part == u"." || part == u"..") return false;
    for (const QChar c : part) {
      if (c == u'\\' || c.unicode() < 0x20) return false;
#ifdef Q_OS_WIN
      if (c == u':') return false;  // a drive, or a stream of a file
#endif
    }
  }
  return true;
}

void say(QHttpServerResponder &r, Status status, const QString &why) {
  QHttpHeaders h = appHeaders();
  h.append(QHttpHeaders::WellKnownHeader::ContentType, "text/plain; charset=utf-8");
  r.write(why.toUtf8(), h, status);
}

void json(QHttpServerResponder &r, const QJsonObject &o) {
  QHttpHeaders h = appHeaders();
  h.append(QHttpHeaders::WellKnownHeader::ContentType, "application/json");
  r.write(QJsonDocument(o).toJson(QJsonDocument::Compact), h, Status::Ok);
}

/** The folder tools/stage-python.js made: beside the program as it is
 *  packaged, or in the build tree. */
QString pythonFolder() {
  const QString here = QCoreApplication::applicationDirPath();
  QStringList places;
  if (const QString said = qEnvironmentVariable("MICROTONE_PYTHON"); !said.isEmpty()) places << said;
#if defined(Q_OS_MACOS)
#if defined(Q_PROCESSOR_ARM)
  const QString arch = QStringLiteral("python-arm64");
#else
  const QString arch = QStringLiteral("python-x86_64");
#endif
  places << here + QStringLiteral("/../Resources/") + arch << here + QStringLiteral("/../../../") + arch;
#elif defined(Q_OS_LINUX)
  places << here + QStringLiteral("/../lib/python");
#endif
  places << here + QStringLiteral("/python");
  for (const QString &p : places) {
    if (QFileInfo::exists(p + QStringLiteral("/microtone-python.json"))) return QDir::cleanPath(p);
  }
  return {};
}

}  // namespace

struct Converter::Job {
  QString id, dir;
  std::unique_ptr<QProcess> process;
  std::unique_ptr<QHttpServerResponder> answer;  // while it runs
};

Converter::Converter(QString webRoot, const FileStore *files, const QString &dataDir, QObject *parent)
    : QObject(parent),
      webRoot_(std::move(webRoot)),
      files_(files),
      jobsDir_(dataDir + QStringLiteral("/converting")),
      jobs_(std::make_unique<QHash<QString, std::shared_ptr<Job>>>()) {
  QDir(jobsDir_).removeRecursively();  // a run that was cut short
  const QString folder = pythonFolder();
  if (folder.isEmpty()) {
    qInfo("converter: no Python beside the app; imports run in the page");
    return;
  }
  QFile note(folder + QStringLiteral("/microtone-python.json"));
  if (note.open(QIODevice::ReadOnly)) about_ = QJsonDocument::fromJson(note.readAll()).object();
  const QString program = folder + u'/' + about_.value(QStringLiteral("program")).toString();
  if (!QFileInfo(program).isExecutable()) {
    qWarning("converter: %s cannot be run; imports run in the page", qUtf8Printable(QDir::toNativeSeparators(program)));
    return;
  }
  python_ = program;
#if defined(Q_OS_WIN)
  const QString flac = folder + QStringLiteral("/microtone-flac.dll");
#elif defined(Q_OS_MACOS)
  const QString flac = folder + QStringLiteral("/microtone-flac.dylib");
#else
  const QString flac = folder + QStringLiteral("/microtone-flac.so");
#endif
  const QString built = QCoreApplication::applicationDirPath() + u'/' + QFileInfo(flac).fileName();  // the build tree's
  if (QFileInfo::exists(flac)) {
    libflac_ = flac;
  } else if (QFileInfo::exists(built)) {
    libflac_ = built;
  }
  qInfo("converter: Python %s, numpy %s%s", qUtf8Printable(about_.value(QStringLiteral("python")).toString()),
        qUtf8Printable(about_.value(QStringLiteral("numpy")).toString()), libflac_.isEmpty() ? "" : ", libFLAC");
}

Converter::~Converter() {
  for (const auto &job : std::as_const(*jobs_)) {
    if (!job->process) continue;
    job->process->disconnect(this);
    job->process->kill();
    job->process->waitForFinished(2000);
  }
  jobs_->clear();
  QDir(jobsDir_).removeRecursively();
}

bool Converter::handles(const QUrl &url) { return url.path().startsWith(kPrefix); }

QJsonObject Converter::describe() const {
  if (python_.isEmpty()) return {};
  return QJsonObject{{QStringLiteral("api"), QStringLiteral("/api/convert")},
                     {QStringLiteral("python"), about_.value(QStringLiteral("python"))},
                     {QStringLiteral("numpy"), about_.value(QStringLiteral("numpy"))},
                     {QStringLiteral("flac"), !libflac_.isEmpty()}};
}

void Converter::picked(const QStringList &paths) {
  for (const QString &path : paths) {
    const QString p = QDir::cleanPath(path);  // KDE's dialog names a folder with a slash at its end
    if (!picked_.contains(p)) picked_.append(p);  // an id is a place in the list: nothing moves
  }
}

void Converter::handle(const QHttpServerRequest &request, QHttpServerResponder &responder) {
  const Method method = request.method();
  if (method != Method::Get && request.headers().value(QHttpHeaders::WellKnownHeader::Origin) != kAppOrigin) {
    say(responder, Status::Forbidden, QStringLiteral("not from the app"));
    return;
  }
  if (python_.isEmpty()) {
    say(responder, Status::NotFound, QStringLiteral("no Python here"));
    return;
  }
  const QStringList names = request.url().path().mid(kPrefix.size()).split(u'/');
  const QUrlQuery query(request.url());
  if (names == QStringList{QStringLiteral("picked")} && method == Method::Post) {
    lookUpPicked(request, responder);
    return;
  }
  if (names.first() != kJob || names.size() > 2) {
    say(responder, Status::NotFound, QStringLiteral("not something the converter does"));
    return;
  }
  if (names.size() == 1) {
    if (method != Method::Post) {
      say(responder, Status::MethodNotAllowed, QStringLiteral("POST for a job"));
      return;
    }
    auto job = std::make_shared<Job>();
    job->id = QString::number(++next_);
    job->dir = jobsDir_ + u'/' + job->id;
    if (!QDir().mkpath(job->dir)) {
      say(responder, Status::InternalServerError, QStringLiteral("cannot make a folder for it"));
      return;
    }
    jobs_->insert(job->id, job);
    json(responder, QJsonObject{{QStringLiteral("id"), job->id}});
    return;
  }

  const std::shared_ptr<Job> job = jobs_->value(names.at(1));
  if (!job) {
    say(responder, Status::NotFound, QStringLiteral("no such job"));
    return;
  }
  if (method == Method::Delete) {
    drop(job->id);
    responder.write(appHeaders(), Status::NoContent);
    return;
  }
  if (method == Method::Post && query.hasQueryItem(QStringLiteral("run"))) {
    run(job.get(), request, responder);
    return;
  }
  const bool put = method == Method::Post;
  const QString name = query.queryItemValue(put ? QStringLiteral("put") : QStringLiteral("get"), QUrl::FullyDecoded);
  if (!jobFileName(name)) {
    say(responder, Status::BadRequest, QStringLiteral("not a file of the job"));
    return;
  }
  const QString path = job->dir + u'/' + name;
  if (put) {
    QDir().mkpath(QFileInfo(path).path());
    QFile file(path);
    const QByteArray body = request.body();
    if (!file.open(QIODevice::WriteOnly | QIODevice::Append) || file.write(body) != body.size() || !file.flush()) {
      say(responder, Status::InternalServerError, QStringLiteral("cannot write it: %1").arg(file.errorString()));
      return;
    }
    responder.write(appHeaders(), Status::NoContent);
    return;
  }
  auto *file = new QFile(path);
  if (!file->open(QIODevice::ReadOnly)) {
    delete file;
    say(responder, Status::NotFound, QStringLiteral("not found"));
    return;
  }
  QHttpHeaders h = appHeaders();
  h.append(QHttpHeaders::WellKnownHeader::ContentType, "application/octet-stream");
  responder.write(file, h, Status::Ok);  // takes the file and closes it when sent
}

void Converter::lookUpPicked(const QHttpServerRequest &request, QHttpServerResponder &responder) const {
  // By what the page's File knows of it: a name with a size and a date, or a
  // folder's name with one file in it.
  const QJsonObject ask = QJsonDocument::fromJson(request.body()).object();
  const QString folder = ask.value(QStringLiteral("folder")).toString();
  for (qsizetype i = picked_.size() - 1; i >= 0; i--) {
    const QFileInfo at(picked_.at(i));
    if (!folder.isEmpty()) {
      const QJsonObject has = ask.value(QStringLiteral("has")).toObject();
      const QString inner = has.value(QStringLiteral("path")).toString();
      if (!at.isDir() || at.fileName() != folder || !jobFileName(inner)) continue;
      const QFileInfo f(at.filePath() + u'/' + inner);
      if (!f.isFile() || double(f.size()) != has.value(QStringLiteral("size")).toDouble()) continue;
    } else {
      if (!at.isFile() || at.fileName() != ask.value(QStringLiteral("name")).toString()) continue;
      if (double(at.size()) != ask.value(QStringLiteral("size")).toDouble()) continue;
      const double apart = double(at.lastModified().toMSecsSinceEpoch()) - ask.value(QStringLiteral("mtime")).toDouble();
      if (qAbs(apart) > 2000) continue;
    }
    json(responder, QJsonObject{{QStringLiteral("id"), int(i)}});
    return;
  }
  say(responder, Status::NotFound, QStringLiteral("not picked in a dialog"));
}

bool Converter::argument(const Job &job, const QJsonValue &value, QString *out, QString *why) const {
  if (value.isString()) {
    // A word or a name, never a path: those are named below, and the shell's to say.
    const QString s = value.toString();
    static const QRegularExpression slash(QStringLiteral("[/\\\\]"));
    const bool path = QDir::isAbsolutePath(s) || s.startsWith(u'/') || s.startsWith(u'\\') ||
                      s.contains(QStringLiteral("../")) || s.contains(QStringLiteral("..\\")) ||
                      (s.startsWith(u'-') && s.contains(slash));
    if (path) *why = QStringLiteral("a path is not an argument");
    *out = s;
    return !path;
  }
  const QJsonObject o = value.toObject();
  if (o.contains(QStringLiteral("job"))) {
    const QString name = o.value(QStringLiteral("job")).toString();
    if (jobFileName(name)) {
      *out = QDir::toNativeSeparators(job.dir + u'/' + name);
      return true;
    }
  } else if (o.contains(QStringLiteral("store"))) {
    const QString path = files_ ? files_->pathFor(o.value(QStringLiteral("store")).toString(),
                                                  o.value(QStringLiteral("path")).toString())
                                : QString();
    if (!path.isEmpty()) {
      QDir().mkpath(QFileInfo(path).path());
      *out = QDir::toNativeSeparators(path);
      return true;
    }
  } else if (o.contains(QStringLiteral("picked"))) {
    const int i = o.value(QStringLiteral("picked")).toInt(-1);
    if (i >= 0 && i < picked_.size()) {
      *out = QDir::toNativeSeparators(picked_.at(i));
      return true;
    }
  }
  *why = QStringLiteral("not an argument: %1").arg(QString::fromUtf8(QJsonDocument(o).toJson(QJsonDocument::Compact)));
  return false;
}

void Converter::run(Job *job, const QHttpServerRequest &request, QHttpServerResponder &responder) {
  static const QRegularExpression scriptName(QStringLiteral("^[a-z0-9_]+\\.py$"));
  const QJsonObject ask = QJsonDocument::fromJson(request.body()).object();
  const QString script = ask.value(QStringLiteral("script")).toString();
  if (job->process || !scriptName.match(script).hasMatch()) {
    say(responder, Status::BadRequest, QStringLiteral("not a script to run"));
    return;
  }
  // -I: isolated, nothing of the person's own Python; the compiled files go to
  // the app's cache, never beside the interpreter (a signed bundle, a folder
  // that may not be written).
  QStringList args{QStringLiteral("-I"), QStringLiteral("-u"), QStringLiteral("-X"), QStringLiteral("utf8"),
                   QStringLiteral("-X"),
                   QStringLiteral("pycache_prefix=") + QDir::toNativeSeparators(QFileInfo(jobsDir_).path() + QStringLiteral("/pycache")),
                   QDir::toNativeSeparators(webRoot_ + QStringLiteral("/src/convert/shellrun.py")), script};
  const QJsonArray given = ask.value(QStringLiteral("argv")).toArray();
  for (const QJsonValue &value : given) {
    QString arg, why;
    if (!argument(*job, value, &arg, &why)) {
      say(responder, Status::BadRequest, why);
      return;
    }
    args << arg;
  }

  job->process = std::make_unique<QProcess>();
  QProcess *p = job->process.get();
  QProcessEnvironment env = QProcessEnvironment::systemEnvironment();
  // Each thread OpenBLAS starts costs memory and time at every start, and no
  // converter calls it.
  env.insert(QStringLiteral("OPENBLAS_NUM_THREADS"), QStringLiteral("1"));
  env.remove(QStringLiteral("MICROTONE_LIBFLAC"));
  if (!libflac_.isEmpty()) env.insert(QStringLiteral("MICROTONE_LIBFLAC"), QDir::toNativeSeparators(libflac_));
  for (const char *tmp : {"TMPDIR", "TEMP", "TMP"}) env.insert(QString::fromLatin1(tmp), QDir::toNativeSeparators(job->dir));
  p->setProcessEnvironment(env);
  p->setWorkingDirectory(job->dir);
  p->setProcessChannelMode(QProcess::MergedChannels);
  p->setStandardInputFile(QProcess::nullDevice());
#ifdef Q_OS_WIN
  p->setCreateProcessArgumentsModifier(
      [](QProcess::CreateProcessArguments *a) { a->flags |= CREATE_NO_WINDOW | BELOW_NORMAL_PRIORITY_CLASS; });
#else
  p->setChildProcessModifier([] {
    if (::nice(10) == -1) { /* then at the app's own priority */ }
#ifdef Q_OS_LINUX
    ::prctl(PR_SET_PDEATHSIG, SIGKILL);  // never outlives the app, however it ends
#endif
  });
#endif

  job->answer = std::make_unique<QHttpServerResponder>(std::move(responder));
  QHttpHeaders h = appHeaders();
  h.append(QHttpHeaders::WellKnownHeader::ContentType, "text/plain; charset=utf-8");
  job->answer->writeBeginChunked(h, Status::Ok);

  const QString id = job->id;
  const auto pass = [this, id] {
    const std::shared_ptr<Job> j = jobs_->value(id);
    if (!j || !j->answer) return;
    // The page went (reloaded, closed): so does its conversion.
    if (j->answer->isResponseCanceled()) {
      QTimer::singleShot(0, this, [this, id] { drop(id); });
      return;
    }
    const QByteArray out = j->process->readAll();
    if (!out.isEmpty()) j->answer->writeChunk(out);
  };
  const auto end = [this, id, pass](int code, bool crashed) {
    pass();
    const std::shared_ptr<Job> j = jobs_->value(id);
    if (!j || !j->answer) return;
    const QJsonObject last{{QStringLiteral("exit"), code}, {QStringLiteral("crashed"), crashed}};
    j->answer->writeEndChunked("\n\x04" + QJsonDocument(last).toJson(QJsonDocument::Compact) + '\n');
    j->answer.reset();
  };
  connect(p, &QProcess::readyRead, this, pass);
  connect(p, &QProcess::finished, this,
          [end](int code, QProcess::ExitStatus how) { end(code, how != QProcess::NormalExit); });
  connect(p, &QProcess::errorOccurred, this, [end, p](QProcess::ProcessError e) {
    if (e != QProcess::FailedToStart) return;  // the others end in finished()
    qWarning("converter: Python did not start: %s", qUtf8Printable(p->errorString()));
    end(-1, true);
  });
  p->start(python_, args);
}

void Converter::drop(const QString &id) {
  const std::shared_ptr<Job> job = jobs_->take(id);
  if (!job) return;
  job->answer.reset();
  if (job->process) {
    job->process->disconnect(this);
    if (job->process->state() != QProcess::NotRunning) {
      job->process->kill();
      job->process->waitForFinished(2000);  // its files are open until it is gone
    }
  }
  QDir(job->dir).removeRecursively();
}

}  // namespace microtone
