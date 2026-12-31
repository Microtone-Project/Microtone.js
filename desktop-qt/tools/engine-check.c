/* engine-check: the engine as this build has it (this compiler, this C
 * library, this processor), rendered with no sound device and no window, for
 * comparing with the WebAssembly one (tools/engine-check.js, which makes
 * <commands> and does the comparing):
 *
 *   engine-check <commands> <frames> <out.f32>
 *
 * <commands>: what the page would send the native audio host to load a song and
 * play it, in the wire's own form (core/audio/native-engine.js encodeFrames).
 * They go through the host's engine side (src/enginehost.c) as they do in the
 * app, at 48 kHz. <out.f32>: <frames> frames of interleaved stereo float.
 *
 * Exit 0: rendered; the time it took is said on stdout. */
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include <time.h>

#include "../src/enginehost.h"

#define RATE 48000
#define SPAN 512

static uint32_t u32(const uint8_t *p)
{
    return (uint32_t)p[0] | (uint32_t)p[1] << 8 | (uint32_t)p[2] << 16 | (uint32_t)p[3] << 24;
}

/** One frame at `p` into `c`; how long it is, or 0 when it is not whole. */
static size_t read_frame(const uint8_t *p, size_t left, MtCommand *c)
{
    size_t at = 0;
    int i;
    memset(c, 0, sizeof *c);
    if (left < 1 || left < (size_t)p[0] + 5) return 0;
    c->nameLen = p[0];
    c->name = (const char *)p + 1;
    at = (size_t)p[0] + 1;
    c->nInts = p[at] | p[at + 1] << 8;
    c->nDoubles = p[at + 2];
    c->nBlobs = p[at + 3];
    at += 4;
    if (c->nBlobs > 4 || left - at < (size_t)c->nInts * 4 + (size_t)c->nDoubles * 8) return 0;
    c->ints = (const int32_t *)(const void *)(p + at);
    at += (size_t)c->nInts * 4;
    c->doubles = (const double *)(const void *)(p + at);
    at += (size_t)c->nDoubles * 8;
    for (i = 0; i < c->nBlobs; i++) {
        if (left - at < 4) return 0;
        c->blobLen[i] = u32(p + at);
        at += 4;
        if (left - at < c->blobLen[i]) return 0;
        c->blob[i] = p + at;
        at += c->blobLen[i];
    }
    return at;
}

static uint8_t *read_file(const char *path, size_t *len)
{
    FILE *f = fopen(path, "rb");
    uint8_t *bytes = NULL;
    long n;
    if (f == NULL) return NULL;
    if (fseek(f, 0, SEEK_END) == 0 && (n = ftell(f)) >= 0 && fseek(f, 0, SEEK_SET) == 0) {
        bytes = (uint8_t *)malloc((size_t)n + 1);
        *len = (size_t)n;
        if (bytes != NULL && fread(bytes, 1, *len, f) != *len) { free(bytes); bytes = NULL; }
    }
    fclose(f);
    return bytes;
}

int main(int argc, char **argv)
{
    size_t len = 0, at = 0;
    uint8_t *commands;
    float *out;
    int frames, n, applied = 0;
    MtHost *host;
    FILE *f;
    clock_t from;
    if (argc != 4 || (frames = atoi(argv[2])) <= 0) {
        fprintf(stderr, "usage: engine-check <commands> <frames> <out.f32> (tools/engine-check.js runs it)\n");
        return 2;
    }
    commands = read_file(argv[1], &len);
    host = mt_host_new(RATE);
    out = (float *)calloc((size_t)frames * 2, sizeof(float));
    if (commands == NULL || host == NULL || out == NULL) {
        fprintf(stderr, "engine-check: cannot read %s, or out of memory\n", argv[1]);
        return 1;
    }
    while (at < len) {
        MtCommand c;
        uint8_t *reply = NULL;
        size_t replyLen = 0;
        const size_t size = read_frame(commands + at, len - at, &c);
        if (size == 0) {
            fprintf(stderr, "engine-check: command %d is not whole\n", applied);
            return 1;
        }
        if (mt_host_apply(host, &c, &reply, &replyLen) == MT_UNKNOWN) {
            fprintf(stderr, "engine-check: the host does not know %.*s\n", c.nameLen, c.name);
            return 1;
        }
        free(reply);
        applied++;
        at += size;
    }
    from = clock();
    for (n = 0; n < frames; n += SPAN) mt_host_render(host, out + (size_t)n * 2, frames - n < SPAN ? frames - n : SPAN);
    printf("%d commands, %d frames in %.0f ms\n", applied, frames, (double)(clock() - from) * 1000.0 / CLOCKS_PER_SEC);
    f = fopen(argv[3], "wb");
    if (f == NULL || fwrite(out, 2 * sizeof(float), (size_t)frames, f) != (size_t)frames || fclose(f) != 0) {
        fprintf(stderr, "engine-check: cannot write %s\n", argv[3]);
        return 1;
    }
    mt_host_free(host);
    free(commands);
    free(out);
    return 0;
}
