#include "codec.h"

#include <QHttpHeaders>
#include <QHttpServerRequest>
#include <QHttpServerResponder>
#include <QThread>
#include <QUrl>
#include <QUrlQuery>

#include <algorithm>
#include <memory>
#include <new>

#include "appserver.h"
#include "zstd.h"

namespace microtone {

namespace {

using Status = QHttpServerResponder::StatusCode;

/** More than any section of a Taud file unpacks to (a 256 MiB pool and its
 *  instruments): a frame's header is the file's word, not to be allocated
 *  on trust. */
constexpr unsigned long long kMostUnpacked = 512ull << 20;

/** Half the machine, eight at most: a song may be playing, and its audio
 *  thread is this process's too. */
int packThreads() { return std::clamp(QThread::idealThreadCount() / 2, 1, 8); }

void refuse(QHttpServerResponder &r, Status status, const char *why) {
  QHttpHeaders h = appHeaders();
  h.append(QHttpHeaders::WellKnownHeader::ContentType, "text/plain; charset=utf-8");
  r.write(QByteArray(why), h, status);
}

}  // namespace

Codec::Codec(QObject *parent) : QObject(parent) {
  pool_.setMaxThreadCount(2);  // packing brings threads of its own
}

Codec::~Codec() { pool_.waitForDone(); }

bool Codec::handles(const QUrl &url) { return url.path().startsWith(QStringLiteral("/api/codec/")); }

QJsonObject Codec::describe() { return QJsonObject{{QStringLiteral("zstd"), QStringLiteral("/api/codec/zstd")}}; }

QByteArray Codec::pack(const QByteArray &raw, int level) {
  const std::unique_ptr<ZSTD_CCtx, decltype(&ZSTD_freeCCtx)> ctx(ZSTD_createCCtx(), &ZSTD_freeCCtx);
  if (!ctx) return {};
  ZSTD_CCtx_setParameter(ctx.get(), ZSTD_c_compressionLevel, level);
  ZSTD_CCtx_setParameter(ctx.get(), ZSTD_c_checksumFlag, 1);
  // One worker is not the same frame as none; one is the same as eight.
  ZSTD_CCtx_setParameter(ctx.get(), ZSTD_c_nbWorkers, packThreads());
  QByteArray frame(qsizetype(ZSTD_compressBound(size_t(raw.size()))), Qt::Uninitialized);
  const size_t n = ZSTD_compress2(ctx.get(), frame.data(), size_t(frame.size()), raw.constData(), size_t(raw.size()));
  if (ZSTD_isError(n)) return {};
  frame.truncate(qsizetype(n));
  return frame;
}

bool Codec::unpack(const QByteArray &frame, QByteArray *raw) {
  // Bit 2 of the frame header's first byte (RFC 8878 §3.1.1.1.1): a checksum.
  if (frame.size() < 5 || !(frame[4] & 4)) return false;
  // CONTENTSIZE_UNKNOWN and _ERROR are the two largest values there are.
  const unsigned long long size = ZSTD_getFrameContentSize(frame.constData(), size_t(frame.size()));
  if (size > kMostUnpacked) return false;
  raw->resizeForOverwrite(qsizetype(size));
  const size_t n = ZSTD_decompress(raw->data(), size_t(size), frame.constData(), size_t(frame.size()));
  return !ZSTD_isError(n) && n == size;
}

void Codec::handle(const QHttpServerRequest &request, QHttpServerResponder &responder) {
  if (request.url().path() != u"/api/codec/zstd") {
    refuse(responder, Status::NotFound, "no such codec");
    return;
  }
  if (request.method() != QHttpServerRequest::Method::Post) {
    refuse(responder, Status::MethodNotAllowed, "POST the bytes");
    return;
  }
  if (request.headers().value(QHttpHeaders::WellKnownHeader::Origin) != kAppOrigin) {
    refuse(responder, Status::Forbidden, "not from the app");
    return;
  }
  const QUrlQuery query(request.url());
  const bool unpacking = query.hasQueryItem(QStringLiteral("unpack"));
  bool isLevel = false;
  const int level = query.queryItemValue(QStringLiteral("pack")).toInt(&isLevel);
  if (!unpacking && (!isLevel || level < 1 || level > ZSTD_maxCLevel())) {
    refuse(responder, Status::BadRequest, "pack=<level> or unpack");
    return;
  }
  // The answer is written on this thread, when the pool's has made it.
  auto held = std::make_shared<QHttpServerResponder>(std::move(responder));
  const QByteArray in = request.body();
  pool_.start([this, held, in, unpacking, level] {
    QByteArray out;
    bool ok = false;
    try {
      if (unpacking) {
        ok = unpack(in, &out);
      } else {
        out = pack(in, level);
        ok = !out.isEmpty();
      }
    } catch (const std::bad_alloc &) {
      ok = false;
    }
    QMetaObject::invokeMethod(
        this,
        [held, out, ok] {
          if (!ok) {
            refuse(*held, Status::UnprocessableEntity, "could not be done here");
            return;
          }
          QHttpHeaders h = appHeaders();
          h.append(QHttpHeaders::WellKnownHeader::ContentType, "application/octet-stream");
          held->write(out, h, Status::Ok);
        },
        Qt::QueuedConnection);
  });
}

}  // namespace microtone
