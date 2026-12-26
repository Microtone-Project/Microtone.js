/* A FLAC file decoded whole, for the bundled Python's sample reader
 * (microtone-worker/samplefiles.py flac_decode, by ctypes): libFLAC's decoder
 * (vendor/flac) behind one function, a small library of its own beside the
 * interpreter.
 *
 * It is a shortcut and never the judge: whatever it does not simply decode — a
 * damaged frame, a depth or a channel count that changes, a length the header
 * does not say — it gives up on, and the reader's own decoder says what the
 * file is.
 */
#include <stdint.h>
#include <stdlib.h>
#include <string.h>

#include "FLAC/stream_decoder.h"

#if defined(_WIN32)
#define EXPORT __declspec(dllexport)
#else
#define EXPORT __attribute__((visibility("default")))
#endif

typedef struct {
  const uint8_t *data;
  size_t size, at;
  int32_t *out;              /* interleaved */
  uint64_t frames, done;     /* wanted, and written so far */
  unsigned channels, bits;
  int failed;
} Job;

static FLAC__StreamDecoderReadStatus on_read(const FLAC__StreamDecoder *d, FLAC__byte buffer[], size_t *bytes,
                                             void *client) {
  Job *j = client;
  size_t n = j->size - j->at;
  (void)d;
  if (n > *bytes) n = *bytes;
  if (n > 0) memcpy(buffer, j->data + j->at, n);
  j->at += n;
  *bytes = n;
  return n > 0 ? FLAC__STREAM_DECODER_READ_STATUS_CONTINUE : FLAC__STREAM_DECODER_READ_STATUS_END_OF_STREAM;
}

static FLAC__StreamDecoderWriteStatus on_write(const FLAC__StreamDecoder *d, const FLAC__Frame *frame,
                                               const FLAC__int32 *const buffer[], void *client) {
  Job *j = client;
  const unsigned channels = j->channels;
  uint64_t n = frame->header.blocksize;
  (void)d;
  if (frame->header.channels != channels || frame->header.bits_per_sample != j->bits) {
    j->failed = 1;
    return FLAC__STREAM_DECODER_WRITE_STATUS_ABORT;
  }
  if (n > j->frames - j->done) n = j->frames - j->done;
  for (unsigned c = 0; c < channels; c++) {
    const FLAC__int32 *in = buffer[c];
    int32_t *out = j->out + j->done * channels + c;
    for (uint64_t i = 0; i < n; i++) out[i * channels] = in[i];
  }
  j->done += n;
  return FLAC__STREAM_DECODER_WRITE_STATUS_CONTINUE;
}

static void on_error(const FLAC__StreamDecoder *d, FLAC__StreamDecoderErrorStatus status, void *client) {
  (void)d;
  (void)status;
  ((Job *)client)->failed = 1;
}

/** `frames` frames of the FLAC stream at `data` (from its "fLaC" on) into
 *  `out`, interleaved: how many there were, or -1 when it is not for this
 *  function to say (above). */
EXPORT int64_t microtone_flac_decode(const uint8_t *data, size_t size, int32_t *out, uint64_t frames, uint32_t channels,
                                     uint32_t bits) {
  Job j = {data, size, 0, out, frames, 0, channels, bits, 0};
  FLAC__StreamDecoder *d = FLAC__stream_decoder_new();
  if (d == NULL) return -1;
  if (FLAC__stream_decoder_init_stream(d, on_read, NULL, NULL, NULL, NULL, on_write, NULL, on_error, &j) !=
      FLAC__STREAM_DECODER_INIT_STATUS_OK) {
    FLAC__stream_decoder_delete(d);
    return -1;
  }
  while (!j.failed && j.done < frames) {
    if (!FLAC__stream_decoder_process_single(d)) j.failed = 1;
    else if (FLAC__stream_decoder_get_state(d) == FLAC__STREAM_DECODER_END_OF_STREAM) break;
  }
  FLAC__stream_decoder_finish(d);
  FLAC__stream_decoder_delete(d);
  return j.failed ? -1 : (int64_t)j.done;
}
