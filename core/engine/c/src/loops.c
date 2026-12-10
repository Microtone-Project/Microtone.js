/* Sample loop lists — the `ILup` section (file format §9.23, engine spec
 * §8.2 "Loop lists", item 415).
 *
 * A record's or a patch's sample has one loop in its sixteen-bit fields. An
 * `ILup` entry gives it a LIST of loops instead, each forward or ping-pong,
 * repeated a number of times (0 = for as long as it is open), and OPEN in a
 * phase of the note: always, held only (until the note's release), or after
 * release only — and its length and play start in 32 bits. Impulse Tracker's
 * sustain loop and loop are the list [sustain, held only], [loop, after
 * release only].
 *
 * The voice walks the list (te_loops_start, te_loops_release,
 * te_loops_spent): it keeps a CURRENT loop and the repeats left on it, and
 * its active loop start, end and mode ARE the current loop's — so every
 * reader of the active loop (the sampler, funk repeat, the invert mask, a
 * formant source, an FM rack's random phase) sees one loop, as ever. Past
 * the end of the list the loop mode is 0 and the voice plays out.
 *
 * A forward loop may CROSSFADE (§8.2 "Loop crossfades"): over the last
 * frames before its end, on a pass that will jump, the frames one loop
 * length back fade in — the frames before its start — so the jump lands where
 * the fade has arrived. The sampler mixes it (sampler.c loop_xfade_gain); a
 * pass that goes on plays the sample as it is.
 *
 * An entry is guarded by a CRC-16 of the sixteen-bit sample fields it stands
 * in for; an entry whose guard does not match the record or patch as it is
 * now is not attached, and the sample plays its sixteen-bit fields. Entries
 * are (re)attached whenever a record, a patch list or the section loads
 * (te_apply_loops), in whatever order a host does those. A voice points at
 * the entry it plays, so a replaced block is retired, never freed. */

#include <math.h>
#include <stdlib.h>
#include <string.h>

#include "taud_internal.h"

#define ILUP_HEADER 16
#define ILUP_LOOP 12

static uint32_t u32le(const uint8_t *p) { return (uint32_t)p[0] | ((uint32_t)p[1] << 8) | ((uint32_t)p[2] << 16) | ((uint32_t)p[3] << 24); }

/* The guard (§9.23): CRC-16/CCITT-FALSE over the pointer, the length, the
 * play start, the loop start and end as they stand in the file, then the loop
 * mode with its sustain bit. */
static uint16_t loop_guard(uint32_t ptr, int len, int playStart, int loopStart, int loopEnd, int loopMode)
{
    uint8_t b[13];
    b[0] = (uint8_t)(ptr & 0xff);
    b[1] = (uint8_t)((ptr >> 8) & 0xff);
    b[2] = (uint8_t)((ptr >> 16) & 0xff);
    b[3] = (uint8_t)((ptr >> 24) & 0xff);
    b[4] = (uint8_t)(len & 0xff); b[5] = (uint8_t)((len >> 8) & 0xff);
    b[6] = (uint8_t)(playStart & 0xff); b[7] = (uint8_t)((playStart >> 8) & 0xff);
    b[8] = (uint8_t)(loopStart & 0xff); b[9] = (uint8_t)((loopStart >> 8) & 0xff);
    b[10] = (uint8_t)(loopEnd & 0xff); b[11] = (uint8_t)((loopEnd >> 8) & 0xff);
    b[12] = (uint8_t)(loopMode & 0x07);
    return te_crc16(0xffff, b, sizeof b);
}

void te_loops_free(TaudEngine *e)
{
    free(e->loopLists);
    e->loopLists = NULL;
    e->loopListCount = 0;
}

/* Attach to one instrument's record and patches the entries whose guards
 * match them as they are now; detach the rest. */
void te_apply_loops(TaudEngine *e, TaudInst *inst)
{
    bool plain = inst->meta == NULL && inst->opl == NULL && inst->psg == NULL && inst->formant == NULL;
    int i;
    inst->loops = NULL;
    for (i = 0; i < inst->patchCount; i++) inst->extraPatches[i].loops = NULL;
    for (i = 0; i < e->loopListCount; i++) {
        const TaudLoopList *L = &e->loopLists[i];
        if (L->inst != inst->index) continue;
        if (L->patch < 0) {
            if (!plain || inst->loops != NULL) continue;
            if (L->guard != loop_guard(inst->samplePtr, inst->sampleLength, inst->samplePlayStart,
                                       inst->sampleLoopStart, inst->sampleLoopEnd, inst->loopMode)) continue;
            inst->loops = L;
        } else if (L->patch < inst->patchCount) {
            TaudPatch *p = &inst->extraPatches[L->patch];
            if (p->loops != NULL) continue;
            if (L->guard != loop_guard(p->samplePtr, p->sampleLength, p->playStart,
                                       p->loopStart, p->loopEnd, p->loopMode)) continue;
            p->loops = L;
        }
    }
}

/* Install the whole `ILup` payload (len 0 = none) and attach it. An entry a
 * reader cannot know — a later version, a reserved bit, more than eight
 * loops, a reserved direction or phase — or one that runs off the end ends
 * the read, keeping what came before. An INVALID entry (a loop that does not
 * end after its start and within the sample, a second one for a record or
 * patch) is skipped. */
void te_set_loops(TaudEngine *e, const uint8_t *s, size_t len)
{
    TaudLoopList *lists = NULL;
    int count = 0, cap = 0, i, k;
    size_t o = 0;
    while (s != NULL && o + ILUP_HEADER <= len) {
        int id = s[o] | (s[o + 1] << 8);
        int patch = s[o + 2] | (s[o + 3] << 8);
        int guard = s[o + 4] | (s[o + 5] << 8);
        int version = s[o + 6];
        int n = s[o + 7];
        TaudLoopList L;
        bool valid = true, stop = false;
        if ((id & ~0x3ff) != 0 || version != 0 || n > LOOP_LIST_MAX) break;
        if (o + ILUP_HEADER + (size_t)n * ILUP_LOOP > len) break;
        memset(&L, 0, sizeof L);
        L.inst = id;
        L.patch = patch == 0xffff ? -1 : patch;
        L.guard = (uint16_t)guard;
        L.length = (int)u32le(s + o + 8);
        L.playStart = (int)u32le(s + o + 12);
        L.n = n;
        if (u32le(s + o + 8) > 0x7fffffffu || u32le(s + o + 12) > 0x7fffffffu) valid = false;
        for (k = 0; k < n; k++) {
            const uint8_t *q = s + o + ILUP_HEADER + (size_t)k * ILUP_LOOP;
            uint32_t a = u32le(q), b = u32le(q + 4);
            int mode = q[8];
            int dir = mode & 0x03, phase = (mode >> 2) & 0x03;
            int xfade = q[10] | (q[11] << 8);
            if (dir == 0 || dir == 3 || phase == 3 || (mode & 0xe0) != 0) { stop = true; break; }
            if (!(b > a) || b > (uint32_t)L.length || L.length < 0) valid = false;
            L.loops[k].start = (int)a;
            L.loops[k].end = (int)b;
            L.loops[k].dir = dir;
            L.loops[k].phase = phase;
            L.loops[k].count = q[9];
            /* A crossfade reaches back one loop length from the frames before
             * the end: no longer than the loop, nor than the frames before its
             * start. A ping-pong loop has none. */
            if (dir == 1 && b > a) {
                uint32_t most = b - a < a ? b - a : a;
                L.loops[k].xfade = (uint32_t)xfade < most ? xfade : (int)most;
                L.loops[k].xfadePower = (mode & 0x10) != 0;
            }
        }
        if (stop) break;
        o += ILUP_HEADER + (size_t)n * ILUP_LOOP;
        if (!valid) continue;
        for (i = 0; i < count; i++) if (lists[i].inst == L.inst && lists[i].patch == L.patch) break;
        if (i < count) continue;
        if (count == cap) {
            int nc = cap ? cap * 2 : 16;
            TaudLoopList *nl = (TaudLoopList *)realloc(lists, sizeof *nl * (size_t)nc);
            if (nl == NULL) { e->oom = true; break; }
            lists = nl;
            cap = nc;
        }
        lists[count++] = L;
    }
    /* A voice may be playing an entry of the old block. */
    te_retire(e, e->loopLists, sizeof(TaudLoopList) * (size_t)e->loopListCount);
    e->loopLists = count > 0 ? lists : NULL;
    e->loopListCount = count;
    if (count == 0) free(lists);
    for (i = 0; i < 1024; i++) te_apply_loops(e, &e->instruments[i]);
}

/* Come into after-release loop L wherever the playhead is (§8.2): a playhead
 * past its end, moving forwards, or below a ping-pong loop's start, moving
 * backwards, lands where the loop would have brought it. */
static void enter_wrapped(TaudVoice *v, const TaudLoop *L)
{
    double len = (double)(L->end - L->start), r;
    if (len < 1.0) len = 1.0;
    if (v->forward && v->samplePos >= L->end) {
        if (L->dir == 1) {
            v->samplePos = L->start + fmod(v->samplePos - L->end, len);
        } else {
            r = fmod(v->samplePos - L->end, 2.0 * len);
            if (r < len) { v->samplePos = L->end - r; v->forward = false; }
            else v->samplePos = L->start + (r - len);
        }
    } else if (!v->forward && L->dir == 2 && v->samplePos < L->start) {
        r = fmod(L->start - v->samplePos, 2.0 * len);
        if (r < len) { v->samplePos = L->start + r; v->forward = true; }
        else v->samplePos = L->end - (r - len);
    }
}

/* Make the first open loop at index k or after the current one. */
static void settle(TaudVoice *v, int k)
{
    const TaudLoopList *list = v->loopList;
    for (; k < list->n; k++) {
        const TaudLoop *L = &list->loops[k];
        bool open = L->phase == LOOP_PHASE_ALWAYS ||
            (L->phase == LOOP_PHASE_HELD && !v->loopReleased) ||
            (L->phase == LOOP_PHASE_RELEASED && v->loopReleased);
        if (!open) continue;
        if (L->phase == LOOP_PHASE_RELEASED) enter_wrapped(v, L);
        else if (v->forward && v->samplePos >= L->end) continue;   /* passed over */
        v->loopIdx = k;
        v->loopLeft = L->count == 0 ? -1 : L->count;   /* -1: for as long as it is open */
        v->activeSampleLoopStart = L->start;
        v->activeSampleLoopEnd = L->end;
        v->activeLoopMode = L->dir;
        if (L->dir == 1) v->forward = true;
        return;
    }
    v->loopIdx = list->n;
    v->loopLeft = 0;
    v->activeLoopMode = 0;
    v->forward = true;
}

/* At a trigger, or when an instrument byte re-binds a sounding note: from
 * the first loop, as the note stands. */
void te_loops_start(TaudVoice *v)
{
    if (v->loopList == NULL) return;
    v->loopReleased = v->keyOff;
    settle(v, 0);
}

/* The note's release: a held-only current loop gives way to the next open
 * one; any other goes on. */
void te_loops_release(TaudVoice *v)
{
    const TaudLoopList *list = v->loopList;
    v->loopReleased = true;
    if (list == NULL || v->loopIdx >= list->n) return;
    if (list->loops[v->loopIdx].phase == LOOP_PHASE_HELD) settle(v, v->loopIdx + 1);
}

/* The current loop's repeats have run out at its end: the playhead goes on
 * past it, under the next open loop. */
void te_loops_spent(TaudVoice *v)
{
    if (v->loopList == NULL || v->loopIdx >= v->loopList->n) return;
    settle(v, v->loopIdx + 1);
}
