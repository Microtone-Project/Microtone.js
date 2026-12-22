// Zstandard for the page, done here (item 439): a project's samples are up to
// 256 MiB, and upstream's own library, on several threads, packs them some ten
// times faster than its WebAssembly build in the page's worker does, and
// unpacks them without holding up the page.
//
//   POST /api/codec/zstd?pack=<level>  the body as one Zstandard frame, with
//                                      its content's size and checksum
//   POST /api/codec/zstd?unpack        the body, one such frame, unpacked
//
// The answer is the bytes; 422 when they cannot be made (a damaged frame, one
// without a content size or a checksum, one larger than any section of a Taud
// file). The page then does the work itself (core/format/native-codec.js).
//
// The checksum is what makes a damaged file known here. Without one this
// library notices less than the page's fzstd does — over half of the damaged
// frames tried unpacked to noise without a word, against a third — so a frame
// that has none (all the page's own encoder writes) is left to the page.
//
// A frame packed here is not byte for byte the page's: zstd's threaded frames
// are laid out in jobs. It is fixed by the input and the level alone, whatever
// the machine's number of cores.
//
// gzip has no endpoint: Chromium's own is native (DecompressionStream).
#pragma once

#include <QJsonObject>
#include <QObject>
#include <QThreadPool>

class QHttpServerRequest;
class QHttpServerResponder;
class QUrl;

namespace microtone {

class Codec : public QObject {
  Q_OBJECT
 public:
  explicit Codec(QObject *parent = nullptr);
  ~Codec() override;  // waits for the work in hand

  /** Is this request the codec's (/api/codec/…)? */
  static bool handles(const QUrl &url);
  /** Answers when the work is done, off the calling thread. */
  void handle(const QHttpServerRequest &request, QHttpServerResponder &responder);

  /** For the page (window.__MICROTONE_NATIVE__.codec). */
  static QJsonObject describe();

  /** `raw` as one frame at `level`; empty on failure (a frame never is). */
  static QByteArray pack(const QByteArray &raw, int level);
  /** `frame` unpacked, into `raw`. False when it cannot be. */
  static bool unpack(const QByteArray &frame, QByteArray *raw);

 private:
  QThreadPool pool_;
};

}  // namespace microtone
