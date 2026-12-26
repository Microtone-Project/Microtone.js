/* Sample fetch + interpolators + anti-click ramps — port of sampler.js. */

#include <stdlib.h>

#include "taud_internal.h"

#define FUNK_XFADE_SAMPLES 64

double te_compute_playback_rate(const TaudEngine *e, const TaudVoice *v, double noteVal, double tuningRatio)
{
    return ((double)v->activeSamplingRate / e->rate) *
           js_pow(2.0, (noteVal - MIDDLE_C + v->activeSampleDetune + v->pitchExcess) / 4096.0) *
           tuningRatio;
}

/* The pool byte at `i` with S $Fxxx's own mask applied. */
static int pool_byte(TaudEngine *e, TaudInst *inst, int i, int binMax, uint32_t basePtr, int ls, int le)
{
    int64_t p = (int64_t)basePtr + i;
    int b = te_pool_at(e, p < binMax ? p : binMax);
    if (inst->invertMaskLen != 0 && le > ls && i >= ls && i < le && te_inst_invert_bit(inst, i - ls, le - ls)) {
        return b ^ 0xff;
    }
    return b;
}

static inline bool plain_fetch_only(const TaudVoice *v, const TaudInst *inst)
{
    return inst->invertMaskLen == 0 &&
        ((inst->modOp == MOD_OFF && inst->modOpExt == 0) || (!inst->modOn && v->modXfade == 0));
}

static inline double pool_point(const TaudEngine *e, int sampleLen, int binMax, uint32_t basePtr, int idx)
{
    int hi = sampleLen - 1;
    int i = idx < 0 ? 0 : idx > hi ? hi : idx;
    int64_t p = (int64_t)basePtr + i;
    return e->pcmU8[te_pool_at(e, p > binMax ? binMax : p)];
}

static double read_modified_sample_point(TaudEngine *e, TaudVoice *v, TaudInst *inst, int idx,
                                         int sampleLen, int binMax, uint32_t basePtr)
{
    int i0 = iclamp(idx, 0, sampleLen - 1);
    int ls = v->activeSampleLoopStart;
    int le = v->activeSampleLoopEnd;
    bool extended = inst->modOpExt != 0;
    const TaudModGeom *g = te_resolve_mod_geom(&v->modGeom, inst, ls, le, sampleLen);
    bool touches = extended
        ? te_ext_mod_touches(g, inst->modInvert, inst->modF, inst->modStepIndex, i0)
        : te_mod_touches(g, inst->modInvert, i0);
    int i;
    double b;
    if (!g->live || !touches) {
        return e->pcmU8[pool_byte(e, inst, i0, binMax, basePtr, ls, le) & 0xff];
    }
    i = extended ? te_mod_address_ext(g, i0, inst)
                 : te_mod_address(g, i0, inst->modRot, inst->modScatter, inst->modSeed);
    {
        int bb = pool_byte(e, inst, i, binMax, basePtr, ls, le);
        if (extended) {
            if (inst->modMaskLen != 0) { if (te_inst_mod_bit(inst, i)) bb ^= 0xff; }
            bb = te_apply_ext_level(inst, bb);
        } else if (inst->modMaskLen != 0) { if (te_inst_mod_bit(inst, i)) bb = bb ^ 0xff; }
        else if (inst->modSub != 0) bb = (bb - inst->modSub) & 0xff;
        b = bb;
    }
    if (v->modXfade > 0) {
        int j = te_mod_address(g, i0, inst->modPrevRot, inst->modPrevScatter, inst->modPrevSeed);
        int p = pool_byte(e, inst, j, binMax, basePtr, ls, le);
        double w;
        if (extended) p = te_apply_ext_level_prev(inst, p);
        else if (inst->modMaskLen != 0) { if (te_inst_mod_bit(inst, j)) p = p ^ 0xff; }
        else if (inst->modPrevSub != 0) p = (p - inst->modPrevSub) & 0xff;
        w = (double)v->modXfade / MOD_XFADE_SAMPLES;
        b = p * w + b * (1.0 - w);
    }
    return (b - 127.5) / 127.5;
}

static inline double read_sample_point(TaudEngine *e, TaudVoice *v, TaudInst *inst, int idx,
                                       int sampleLen, int binMax, uint32_t basePtr)
{
    if (plain_fetch_only(v, inst)) return pool_point(e, sampleLen, binMax, basePtr, idx);
    return read_modified_sample_point(e, v, inst, idx, sampleLen, binMax, basePtr);
}

static int pcm_to_15bit(double x)
{
    return (int)dmin(js_round(x * 16384.0), 16383);
}

#define READ(ix) (plain ? pool_point(e, sampleLen, binMax, basePtr, (ix)) \
                        : read_sample_point(e, v, inst, (ix), sampleLen, binMax, basePtr))

/* The 4-point cubic Hermite of spec §8.3 (Catmull-Rom; Niemitalo's x-form):
 * the segment's coefficients from the four bytes around it, the cubic
 * evaluated term by term. The order of every operation is part of the result. */
static inline double hermite4(double ym1, double y0, double y1, double y2, double x)
{
    double c1 = 0.5 * (y1 - ym1);
    double c2 = ym1 - 2.5 * y0 + 2.0 * y1 - 0.5 * y2;
    double c3 = 0.5 * (y2 - ym1) + 1.5 * (y0 - y1);
    return y0 + c1 * x + c2 * (x * x) + c3 * (x * x * x);
}

/* The Hermite's impulse response t samples from its centre: what one byte
 * weighs at a position outside [i0, i0 + 1). */
static double hermite_kernel(double t)
{
    double a = fabs(t);
    if (a < 1.0) return (1.5 * a - 2.5) * (a * a) + 1.0;
    if (a < 2.0) return ((-0.5 * a + 2.5) * a - 4.0) * a + 2.0;
    return 0.0;
}

/* Interpolate ONE channel at the voice's current position WITHOUT advancing it. */
static double interpolate_channel(TaudEngine *e, TaudVoice *v, TaudInst *inst, int interpMode,
                                  int sampleLen, int binMax, uint32_t basePtr, int *dpcm)
{
    int i0 = iclamp((int)trunc(dclamp(v->samplePos, -2147483648.0, 2147483647.0)), 0, sampleLen - 1);
    double frac = v->samplePos - i0;
    bool plain = plain_fetch_only(v, inst);

    switch (interpMode) {
    case INTERP_DEFAULT: {
        /* The 4-point Hermite of spec §8.3, over the bytes i0 − 1 … i0 + 2. */
        double acc;
        int j;
        if (plain) {
            int64_t base = (int64_t)basePtr + i0;
            /* The interior, which is nearly always: every tap is inside the
             * sample and the pool, and i0 was not clamped, so frac is in
             * [0, 1). Otherwise the paths below read the same bytes. */
            if (i0 >= HERMITE_BEHIND && i0 + HERMITE_AHEAD <= sampleLen - 1 && base + HERMITE_AHEAD <= binMax &&
                (uint64_t)(base + HERMITE_AHEAD) < e->samplePoolLen) {
                const uint8_t *bin = e->sampleBin + base;
                const double *pcm = e->pcmU8;
                return hermite4(pcm[bin[-1]], pcm[bin[0]], pcm[bin[1]], pcm[bin[2]], frac);
            }
        }
        /* A tap off the sample reads the nearest byte it has; the
         * instrument's bytes may be modified as they are read. */
        if (frac >= 0.0 && frac < 1.0) {
            return hermite4(READ(i0 - 1), READ(i0), READ(i0 + 1), READ(i0 + 2), frac);
        }
        /* The position itself has left the sample (a funk-repeat window may
         * reach past its end): frac is outside [0, 1), and the bytes still
         * within the kernel's two samples of it are summed by their weight.
         * Past those the voice is silent. */
        if (!(frac > -4.0 && frac < 5.0)) return 0.0; /* out of every tap's reach */
        acc = 0.0;
        for (j = -2; j <= 3; j++) {
            double w = hermite_kernel(frac - j);
            if (w == 0.0) continue;
            acc += READ(i0 + j) * w;
        }
        return acc;
    }
    case INTERP_SNES: {
        int oldest = pcm_to_15bit(READ(i0 - 1));
        int olders = pcm_to_15bit(READ(i0));
        int olds = pcm_to_15bit(READ(i0 + 1));
        int news = pcm_to_15bit(READ(i0 + 2));
        int offset = (int)dclamp(trunc(frac * 256.0), 0.0, 255.0);
        int32_t out = asr32(SNES_GAUSS[0xff - offset] * oldest, 10);
        out += asr32(SNES_GAUSS[0x1ff - offset] * olders, 10);
        out += asr32(SNES_GAUSS[0x100 + offset] * olds, 10);
        out &= 0xffff;
        if (out >= 0x8000) out -= 0x10000;
        out += asr32(SNES_GAUSS[offset] * news, 10);
        out = iclamp(out, -32768, 32767);
        return asr32(out, 1) / 16384.0;
    }
    case INTERP_NES_DPCM: {
        double target = READ(i0);
        int targetLevel = iclamp((int)trunc((target + 1.0) * 63.5), 0, 127);
        if (targetLevel > *dpcm && *dpcm <= 125) *dpcm += 2;
        else if (targetLevel < *dpcm && *dpcm >= 2) *dpcm -= 2;
        return (*dpcm - 63.5) / 63.5;
    }
    case INTERP_NONE:
    case INTERP_A500:
    case INTERP_A1200:
    default:
        return READ(i0);
    }
}
#undef READ

static void arm_funk_xfade(TaudVoice *v, int offset, double windowLen)
{
    double rate, grain;
    int len;
    if (offset == 0) return;
    rate = fabs(v->currentPlaybackRate);
    grain = rate > 0 ? floor(windowLen / rate) : FUNK_XFADE_SAMPLES;
    len = (int)dmin(FUNK_XFADE_SAMPLES, dmax(1, grain));
    v->funkXfade = len;
    v->funkXfadeLen = len;
    v->funkXfadeOffset = offset;
}

static void arm_mod_funk_xfade(TaudVoice *v, int offset, double windowLen)
{
    double rate, grain;
    int len;
    if (offset == 0) return;
    rate = fabs(v->currentPlaybackRate);
    grain = rate > 0 ? floor(windowLen / rate) : FUNK_XFADE_SAMPLES;
    len = (int)dmin(FUNK_XFADE_SAMPLES, dmax(1, grain));
    v->modFunkXfade = len;
    v->modFunkXfadeLen = len;
    v->modFunkXfadeOffset = offset;
}

static double ghost_channel(TaudEngine *e, TaudVoice *v, TaudInst *inst, int interpMode,
                            int sampleLen, int binMax, uint32_t basePtr, int *dpcm, int offset)
{
    double keepPos = v->samplePos;
    int keepDpcm = *dpcm;
    double g;
    v->samplePos = keepPos + offset;
    g = interpolate_channel(e, v, inst, interpMode, sampleLen, binMax, basePtr, dpcm);
    v->samplePos = keepPos;
    *dpcm = keepDpcm;
    return g;
}

/* A loop list's crossfade (§8.2 "Loop crossfades"): true while the current
 * loop is a forward one with a crossfade and this pass will jump — its
 * repeats not spent, no funk window moving the loop. */
static inline bool loop_xfade_live(const TaudVoice *v, const TaudInst *inst)
{
    const TaudLoop *L;
    if (v->loopList == NULL || v->loopIdx >= v->loopList->n || v->loopLeft == 0 || v->takeInst != 0) return false;
    L = &v->loopList->loops[v->loopIdx];
    return L->xfade > 0 && v->forward && (v->activeLoopMode & 3) == 1 &&
        v->funkPos < 0 && v->funkWindow < 0 && !te_is_ext_funk_op(inst->modOpExt);
}

/* The read at the voice's position with the crossfade mixed in: inside the
 * last `xfade` frames before the loop's end, the frames one loop length back
 * come in, linearly or at equal power, reaching them whole at the end —
 * where the jump lands. */
static double loop_xfade_mix(TaudEngine *e, TaudVoice *v, TaudInst *inst, int interpMode,
                             int sampleLen, int binMax, uint32_t basePtr, int *dpcm, double sample)
{
    const TaudLoop *L = &v->loopList->loops[v->loopIdx];
    double x0 = (double)(L->end - L->xfade), w, ghost;
    if (!(v->samplePos >= x0 && v->samplePos < L->end)) return sample;
    w = (v->samplePos - x0) / L->xfade;
    ghost = ghost_channel(e, v, inst, interpMode, sampleLen, binMax, basePtr, dpcm, -(L->end - L->start));
    if (L->xfadePower) return sample * sqrt(1.0 - w) + ghost * sqrt(w);
    return sample * (1.0 - w) + ghost * w;
}

static void begin_ramp_out(TaudVoice *v, int samples)
{
    if (v->rampOutSamples > 0) return;
    v->rampOutSamples = samples;
    v->rampOutGain = 1.0;
    v->rampOutStep = 1.0 / samples;
}

void te_start_ramp_out(TaudEngine *e, TaudVoice *v) { begin_ramp_out(v, e->rampOutSamples); }
void te_start_cut_ramp(TaudEngine *e, TaudVoice *v)
{
    v->ranOut = false;      /* cut: no Q brings it back */
    begin_ramp_out(v, e->attackRampSamples);
}

/* The playhead reached the sample's end: the voice ends, and a Q may strike
 * it again (tick.c retrigger_note). */
static void run_out(TaudEngine *e, TaudVoice *v)
{
    if (v->rampOutSamples > 0) return;
    v->ranOut = true;
    te_start_ramp_out(e, v);
}

/* A loop list's voice at its current loop's end (§8.2 "Loop lists"): true
 * when the loop's repeats have run out and the playhead goes on past it
 * (te_loops_spent has moved the voice on); false = loop as ever. */
static inline bool loop_goes_on(TaudVoice *v)
{
    if (v->loopList == NULL || v->loopLeft < 0) return false;
    if (v->loopLeft > 0) { v->loopLeft--; return false; }
    te_loops_spent(v);
    return true;
}

/* A loop list's voice at the first step after its note's release. */
static inline void loop_release_check(TaudVoice *v)
{
    if (v->loopList != NULL && v->keyOff && !v->loopReleased) te_loops_release(v);
}

/* A ping-pong loop [start, end) turns the playhead round where it ran out,
 * and the way it went too far is gone back on the other side: a clamp at the
 * end would lose it at every turn, and play a short loop flat. */
static inline void pong_at_end(TaudVoice *v, double start, double end)
{
    double len = dmax(end - start, 1.0), over = v->samplePos - end;
    if (over >= 2.0 * len) over = fmod(over, 2.0 * len);
    if (over < len) { v->samplePos = end - over; v->forward = false; }
    else v->samplePos = start + (over - len);
}

static inline void pong_at_start(TaudVoice *v, double start, double end)
{
    double len = dmax(end - start, 1.0), under = start - v->samplePos;
    if (under >= 2.0 * len) under = fmod(under, 2.0 * len);
    if (under < len) { v->samplePos = start + under; v->forward = true; }
    else v->samplePos = end - (under - len);
}

/* The end of a pass, `over` frames gone by, at `end`: true when an instrument
 * number has waited for it (Z $D111) and its sample plays on from there — or,
 * having no loop, stops the voice as out of sample. */
static bool pass_taken(TaudEngine *e, TaudVoice *v, double over, double end)
{
    if (v->takeInst == 0) return false;
    if (te_take_waiting(e, v, over)) return true;
    v->samplePos = dmax(end - 1.0, 0.0);
    v->ranOut = true;
    begin_ramp_out(v, e->attackRampSamples);    /* a stop, not a sample's own end */
    return true;
}

/* advance_sample_pos where there is no funk window and no extended funk: the
 * loop is the sample's own, and this is the arithmetic below with the
 * windows' bookkeeping left out — the path nearly every fetch takes (an FM
 * rack's operators take it several times an output sample). */
static inline void advance_plain(TaudEngine *e, TaudVoice *v, int sampleLen, double step)
{
    double start, end;
    loop_release_check(v);
    start = v->activeSampleLoopStart;
    end = dmax(v->activeSampleLoopEnd, 1.0);
    if (v->forward) {
        int mode;
        v->samplePos += step;
        mode = ((v->activeLoopMode & 0x04) != 0 && v->keyOff) ? 0 : v->activeLoopMode & 3;
        if (mode == 1) {
            if (v->samplePos >= end && !pass_taken(e, v, v->samplePos - end, end) && !loop_goes_on(v)) {
                v->samplePos -= dmax(end - start, 1.0);
            }
        } else if (mode == 2) {
            if (v->samplePos >= end && !pass_taken(e, v, v->samplePos - end, end) && !loop_goes_on(v)) {
                pong_at_end(v, start, end);
            }
        } else if (v->samplePos >= sampleLen && !pass_taken(e, v, v->samplePos - sampleLen, sampleLen)) {
            v->samplePos = dmax(sampleLen - 1, 0.0);
            run_out(e, v);
        }
    } else {
        v->samplePos -= step;
        if (v->samplePos < start) pong_at_start(v, start, end);
    }
}

/* Step samplePos by `step` — the playback rate, or its share of one of an
 * oversampled rack's sub-steps — and apply the loop/end rules. */
static void advance_sample_pos(TaudEngine *e, TaudVoice *v, TaudInst *inst, int sampleLen, double step)
{
    bool zWindowed, extFunkLive, extWindowed;
    double zLoopStart, zLoopEnd, extLoopStart, extLoopEnd, loopStart, loopEnd;

    if (v->funkPos < 0 && v->funkWindow < 0 && !te_is_ext_funk_op(inst->modOpExt)) {
        advance_plain(e, v, sampleLen, step);
        return;
    }
    loop_release_check(v);

    zWindowed = v->funkPos >= 0 || v->funkWindow >= 0;
    zLoopStart = v->funkWindow >= 0 ? v->funkWindow : v->activeSampleLoopStart;
    zLoopEnd = zWindowed
        ? zLoopStart + dmax(v->activeSampleLoopEnd - v->activeSampleLoopStart, 1.0)
        : dmax(v->activeSampleLoopEnd, 1.0);

    extFunkLive = te_is_ext_funk_op(inst->modOpExt);
    extWindowed = extFunkLive && (inst->modFunkPos >= 0 || v->modFunkWindow >= 0);
    extLoopStart = extWindowed && v->modFunkWindow >= 0
        ? v->modFunkWindow : v->activeSampleLoopStart;
    extLoopEnd = extWindowed ? extLoopStart + dmax(inst->modFunkLen, 1.0) : zLoopEnd;

    loopStart = extWindowed ? extLoopStart : zLoopStart;
    loopEnd = extWindowed ? extLoopEnd : zLoopEnd;

    if (v->forward) {
        int effectiveLoopMode;
        v->samplePos += step;
        effectiveLoopMode = ((v->activeLoopMode & 0x04) != 0 && v->keyOff) ? 0 : v->activeLoopMode & 3;
        switch (effectiveLoopMode) {
        case 0:
        case 3:
            if (v->samplePos >= sampleLen && !pass_taken(e, v, v->samplePos - sampleLen, sampleLen)) {
                v->samplePos = dmax(sampleLen - 1, 0.0);
                run_out(e, v);
            }
            break;
        case 1:
            if (v->samplePos >= loopEnd && !pass_taken(e, v, v->samplePos - loopEnd, loopEnd) && !loop_goes_on(v)) {
                double overshoot = v->samplePos - loopEnd;
                if (extWindowed) {
                    double prevWindow = extLoopStart;
                    if (inst->modFunkPos >= 0) v->modFunkWindow = inst->modFunkPos;
                    arm_mod_funk_xfade(v, (int)(prevWindow - v->modFunkWindow), loopEnd - loopStart);
                    v->samplePos = v->modFunkWindow + overshoot;
                } else if (zWindowed) {
                    double prevWindow = zLoopStart;
                    if (v->funkPos >= 0) v->funkWindow = v->funkPos;
                    arm_funk_xfade(v, (int)(prevWindow - v->funkWindow), loopEnd - loopStart);
                    v->samplePos = v->funkWindow + overshoot;
                } else {
                    v->samplePos -= dmax(loopEnd - loopStart, 1.0);
                }
            }
            break;
        case 2:
            if (v->samplePos >= loopEnd && !pass_taken(e, v, v->samplePos - loopEnd, loopEnd) && !loop_goes_on(v)) {
                pong_at_end(v, loopStart, loopEnd);
            }
            break;
        }
    } else {
        v->samplePos -= step;
        if (v->samplePos < loopStart) {
            if (extWindowed) {
                double prevWindow = extLoopStart;
                if (inst->modFunkPos >= 0) v->modFunkWindow = inst->modFunkPos;
                arm_mod_funk_xfade(v, (int)(prevWindow - v->modFunkWindow), loopEnd - loopStart);
                v->samplePos = v->modFunkWindow + (loopStart - v->samplePos);
                v->forward = true;
            } else if (zWindowed) {
                double prevWindow = zLoopStart;
                if (v->funkPos >= 0) v->funkWindow = v->funkPos;
                arm_funk_xfade(v, (int)(prevWindow - v->funkWindow), loopEnd - loopStart);
                v->samplePos = v->funkWindow + (loopStart - v->samplePos);
                v->forward = true;
            } else {
                pong_at_start(v, loopStart, loopEnd);
            }
        }
    }
}

void te_fetch_tracker_sample_stereo(TaudEngine *e, TaudVoice *v, TaudInst *inst, int interpMode, double out[2])
{
    int sampleLen, binMax = SAMPLE_BIN_TOTAL - 1;
    if (inst->index == 0) { out[0] = 0.0; out[1] = 0.0; return; }
    sampleLen = imax(v->activeSampleLength, 1);
    out[0] = interpolate_channel(e, v, inst, interpMode, sampleLen, binMax, v->activeSamplePtr, &v->nesDpcmCounter);
    out[1] = interpolate_channel(e, v, inst, interpMode, sampleLen, binMax, v->activeChanPtr2, &v->right.nesDpcmCounter);
    if (loop_xfade_live(v, inst)) {
        out[0] = loop_xfade_mix(e, v, inst, interpMode, sampleLen, binMax, v->activeSamplePtr, &v->nesDpcmCounter, out[0]);
        out[1] = loop_xfade_mix(e, v, inst, interpMode, sampleLen, binMax, v->activeChanPtr2, &v->right.nesDpcmCounter, out[1]);
    }
    if (v->funkXfade > 0) {
        double w = (double)v->funkXfade / v->funkXfadeLen;
        out[0] = ghost_channel(e, v, inst, interpMode, sampleLen, binMax, v->activeSamplePtr,
                               &v->nesDpcmCounter, v->funkXfadeOffset) * w + out[0] * (1.0 - w);
        out[1] = ghost_channel(e, v, inst, interpMode, sampleLen, binMax, v->activeChanPtr2,
                               &v->right.nesDpcmCounter, v->funkXfadeOffset) * w + out[1] * (1.0 - w);
        v->funkXfade--;
    }
    if (v->modFunkXfade > 0) {
        double w = (double)v->modFunkXfade / v->modFunkXfadeLen;
        out[0] = ghost_channel(e, v, inst, interpMode, sampleLen, binMax, v->activeSamplePtr,
                               &v->nesDpcmCounter, v->modFunkXfadeOffset) * w + out[0] * (1.0 - w);
        out[1] = ghost_channel(e, v, inst, interpMode, sampleLen, binMax, v->activeChanPtr2,
                               &v->right.nesDpcmCounter, v->modFunkXfadeOffset) * w + out[1] * (1.0 - w);
        v->modFunkXfade--;
    }
    if (v->modXfade > 0) v->modXfade--;
    if (v->rampOutSamples <= 0) advance_sample_pos(e, v, inst, sampleLen, v->currentPlaybackRate);
}

/* The read position a phase-modulated fetch lands on. */
static double wrap_read_pos(const TaudVoice *v, double pos, int sampleLen)
{
    int mode = v->activeLoopMode & 3;
    int ls = v->activeSampleLoopStart;
    int le = v->activeSampleLoopEnd;
    if ((mode == 1 || mode == 2) && le > ls) {
        int span = le - ls;
        double p = fmod(pos - ls, span);
        if (p < 0) p += span;
        return ls + p;
    }
    return dmin(dmax(pos, 0), sampleLen - 1);
}

double te_fetch_tracker_sample(TaudEngine *e, TaudVoice *v, TaudInst *inst, int interpMode, double posOffset)
{
    int sampleLen, binMax = SAMPLE_BIN_TOTAL - 1;
    double keepPos, sample;
    if (inst->index == 0) return 0.0;

    sampleLen = imax(v->activeSampleLength, 1);
    keepPos = v->samplePos;
    if (posOffset != 0) v->samplePos = wrap_read_pos(v, keepPos + posOffset, sampleLen);
    sample = interpolate_channel(e, v, inst, interpMode, sampleLen, binMax, v->activeSamplePtr, &v->nesDpcmCounter);
    if (loop_xfade_live(v, inst)) {
        sample = loop_xfade_mix(e, v, inst, interpMode, sampleLen, binMax, v->activeSamplePtr, &v->nesDpcmCounter, sample);
    }
    if (v->funkXfade > 0) {
        double w = (double)v->funkXfade / v->funkXfadeLen;
        sample = ghost_channel(e, v, inst, interpMode, sampleLen, binMax, v->activeSamplePtr,
                               &v->nesDpcmCounter, v->funkXfadeOffset) * w + sample * (1.0 - w);
        v->funkXfade--;
    }
    if (v->modFunkXfade > 0) {
        double w = (double)v->modFunkXfade / v->modFunkXfadeLen;
        sample = ghost_channel(e, v, inst, interpMode, sampleLen, binMax, v->activeSamplePtr,
                               &v->nesDpcmCounter, v->modFunkXfadeOffset) * w + sample * (1.0 - w);
        v->modFunkXfade--;
    }
    if (posOffset != 0) v->samplePos = keepPos;

    if (v->modXfade > 0) v->modXfade--;
    if (v->rampOutSamples > 0) return sample;
    advance_sample_pos(e, v, inst, sampleLen, v->currentPlaybackRate);
    return sample;
}

/* The same fetch as one of the `n` sub-steps an oversampled FM rack takes per
 * output frame (spec §5.5.1): the position moves a n-th of the playback rate,
 * and what is counted in output samples — the crossfades of funk repeat and
 * of the sample modifications — counts once a frame, on the `last` sub-step. */
double te_fetch_tracker_sample_sub(TaudEngine *e, TaudVoice *v, TaudInst *inst, int interpMode, double posOffset,
                                   int n, bool last)
{
    int sampleLen, binMax = SAMPLE_BIN_TOTAL - 1;
    double keepPos, sample;
    if (inst->index == 0) return 0.0;

    sampleLen = imax(v->activeSampleLength, 1);
    keepPos = v->samplePos;
    if (posOffset != 0) v->samplePos = wrap_read_pos(v, keepPos + posOffset, sampleLen);
    sample = interpolate_channel(e, v, inst, interpMode, sampleLen, binMax, v->activeSamplePtr, &v->nesDpcmCounter);
    if (loop_xfade_live(v, inst)) {
        sample = loop_xfade_mix(e, v, inst, interpMode, sampleLen, binMax, v->activeSamplePtr, &v->nesDpcmCounter, sample);
    }
    if (v->funkXfade > 0) {
        double w = (double)v->funkXfade / v->funkXfadeLen;
        sample = ghost_channel(e, v, inst, interpMode, sampleLen, binMax, v->activeSamplePtr,
                               &v->nesDpcmCounter, v->funkXfadeOffset) * w + sample * (1.0 - w);
        if (last) v->funkXfade--;
    }
    if (v->modFunkXfade > 0) {
        double w = (double)v->modFunkXfade / v->modFunkXfadeLen;
        sample = ghost_channel(e, v, inst, interpMode, sampleLen, binMax, v->activeSamplePtr,
                               &v->nesDpcmCounter, v->modFunkXfadeOffset) * w + sample * (1.0 - w);
        if (last) v->modFunkXfade--;
    }
    if (posOffset != 0) v->samplePos = keepPos;

    if (last && v->modXfade > 0) v->modXfade--;
    if (v->rampOutSamples > 0) return sample;
    advance_sample_pos(e, v, inst, sampleLen, v->currentPlaybackRate / n);
    return sample;
}

/* One sub-step of an FM operator (fm.c), the common case written out: the
 * Hermite over a plain sample, every tap inside it, no crossfade under
 * way (a loop's included), no funk window, not ramping out. It is te_fetch_tracker_sample_sub
 * with the branches that case never takes left out — the same arithmetic in
 * the same order, so the same bits — and anything else goes to that. A rack
 * reads several operators several times an output sample, and the generic
 * fetch spent most of its time deciding it was in this case. */
double te_fetch_operator_sub(TaudEngine *e, TaudVoice *v, TaudInst *inst, int interpMode, double posOffset,
                             int n, bool last)
{
    if (interpMode == INTERP_DEFAULT && inst->index != 0 && v->rampOutSamples <= 0 &&
        v->funkXfade == 0 && v->modFunkXfade == 0 && v->modXfade == 0 &&
        v->funkPos < 0 && v->funkWindow < 0 && !te_is_ext_funk_op(inst->modOpExt) && plain_fetch_only(v, inst) &&
        !loop_xfade_live(v, inst)) {
        int sampleLen = imax(v->activeSampleLength, 1);
        double pos = posOffset != 0 ? wrap_read_pos(v, v->samplePos + posOffset, sampleLen) : v->samplePos;
        int i0 = iclamp((int)trunc(dclamp(pos, -2147483648.0, 2147483647.0)), 0, sampleLen - 1);
        int64_t base = (int64_t)v->activeSamplePtr + i0;
        if (i0 >= HERMITE_BEHIND && i0 + HERMITE_AHEAD <= sampleLen - 1 &&
            base + HERMITE_AHEAD <= SAMPLE_BIN_TOTAL - 1 && (uint64_t)(base + HERMITE_AHEAD) < e->samplePoolLen) {
            const uint8_t *bin = e->sampleBin + base;
            const double *pcm = e->pcmU8;
            double acc = hermite4(pcm[bin[-1]], pcm[bin[0]], pcm[bin[1]], pcm[bin[2]], pos - i0);
            advance_plain(e, v, sampleLen, v->currentPlaybackRate / n);
            return acc;
        }
    }
    return te_fetch_tracker_sample_sub(e, v, inst, interpMode, posOffset, n, last);
}

/* How high an FM operator's sound reaches, in cycles per sample of its own:
 * its loop's steepest step over 2π times its half-range — a sine's own
 * frequency, and more for anything with a corner or noise in it. Negative
 * when the operator is not a plainly read cycle and must stay at its rack's
 * rate: no loop, or a loop too long to be one cycle, a lead-in before it, a
 * sample modulation or funk window, a chip. The bytes are read now, at the
 * trigger, so a sample changed under a sounding note keeps its note's band. */
double te_fm_operator_band(const TaudEngine *e, const TaudVoice *v, const TaudInst *inst)
{
    int mode = v->activeLoopMode & 3, ls = v->activeSampleLoopStart, le = v->activeSampleLoopEnd, i;
    int64_t base = (int64_t)v->activeSamplePtr;
    double lo, hi, prev, step = 0.0;
    if (inst->index == 0 || v->opl != NULL || v->psg != NULL || v->formant != NULL) return -1.0;
    if (!plain_fetch_only(v, inst) || v->funkPos >= 0 || v->funkWindow >= 0 || te_is_ext_funk_op(inst->modOpExt)) return -1.0;
    if ((mode != 1 && mode != 2) || ls < 0 || le - ls < 2 || le - ls > FM_BAND_SCAN_MAX) return -1.0;
    if (le > v->activeSampleLength || v->samplePos < ls) return -1.0;
    /* A forward loop turns from its last byte to its first; a ping-pong one
     * turns back on itself, with no step across. */
    prev = e->pcmU8[te_pool_at(e, base + (mode == 1 ? le - 1 : ls))];
    lo = hi = prev;
    for (i = ls; i < le; i++) {
        double x = e->pcmU8[te_pool_at(e, base + i)];
        double d = fabs(x - prev);
        if (d > step) step = d;
        if (x < lo) lo = x;
        if (x > hi) hi = x;
        prev = x;
    }
    if (!(hi > lo)) return 0.0;
    return step / (3.141592653589793 * (hi - lo));
}

void te_start_fast_fade(TaudEngine *e, TaudVoice *v)
{
    double ticks;
    if (!v->active) return;
    te_release_fire(e, v);
    v->noteFading = true;
    ticks = dmax(FAST_FADE_SEC * TE_TICK_BPM(e) * 0.4, 1.0);
    v->activeFadeoutStep = (int)dmin(dmax(js_round(1024.0 / ticks), 1), 0xfff);
    v->fadeoutOwn = false;
}

/* How many samples a move from one rate to another takes (§8.8). The slope of
 * the output follows the rate, so any glide at all leaves it without a corner;
 * what a shorter one costs is the click, and the attack ramp's length keeps
 * that some 55 dB down at the worst (a full-scale bass note leaping an octave
 * where it is steepest; no glide at all is 20 dB louder). */
static int pitch_glide_samples(const TaudEngine *e, double cur, double target, double spt, int kind)
{
    int tick = spt >= 1 ? (int)js_round(spt) : 1;
    double up, down, interval, len;
    int n, fl;
    if (kind == PITCH_GLIDE_SLIDE) return tick;     /* motion, whatever its size */
    if (!(cur > 0.0) || !(target > 0.0)) return 1;
    up = target / cur;
    down = cur / target;
    interval = (up > down ? up : down) - 1.0;
    if (interval <= PITCH_GLIDE_FULL_RATIO) return tick;
    len = (tick * PITCH_GLIDE_FULL_RATIO) / interval;
    if (kind == PITCH_GLIDE_NOTE) len = (len * PITCH_GLIDE_FULL_RATIO) / interval;
    n = (int)js_round(len);
    fl = e->attackRampSamples < tick ? e->attackRampSamples : tick;
    return n < fl ? fl : n;
}

void te_advance_pitch_ramp(TaudEngine *e, TaudVoice *v, double spt)
{
    double target = v->playbackRate;
    if (v->snapPlaybackRate) {
        v->currentPlaybackRate = target;
        v->pitchRampSamples = 0;
        v->pitchRampStep = 0.0;
        v->snapPlaybackRate = false;
        return;
    }
    /* The target moved under a glide still running — a tick a sample shorter
     * than the glide, or anything that set the rate mid-tick: glide on from
     * HERE to the new target, never land on it from the old glide's last step. */
    if (v->pitchRampSamples > 0 && target != v->pitchRampTarget) v->pitchRampSamples = 0;
    if (v->pitchRampSamples > 0) {
        v->currentPlaybackRate += v->pitchRampStep;
        v->pitchRampSamples--;
        if (v->pitchRampSamples == 0) v->currentPlaybackRate = target;
    } else if (v->currentPlaybackRate != target) {
        int n = pitch_glide_samples(e, v->currentPlaybackRate, target, spt, v->pitchGlide);
        v->pitchRampTarget = target;
        if (n <= 1) {
            v->currentPlaybackRate = target;
            v->pitchRampSamples = 0;
            v->pitchRampStep = 0.0;
        } else {
            v->pitchRampStep = (target - v->currentPlaybackRate) / n;
            v->pitchRampSamples = n - 1;
            v->currentPlaybackRate += v->pitchRampStep;
        }
    }
}

double te_advance_pan_ramp(TaudEngine *e, TaudVoice *v, double target, bool wrap)
{
    if (wrap && !v->snapPan) {
        double d = target - v->currentPan;
        if (d > 256) v->currentPan += 512;
        else if (d < -256) v->currentPan -= 512;
    }
    if (v->snapPan) {
        v->currentPan = target;
        v->panRampSamples = 0;
        v->panRampStep = 0.0;
        v->snapPan = false;
        return target;
    }
    if (v->panRampSamples > 0) {
        v->currentPan += v->panRampStep;
        v->panRampSamples--;
        if (v->panRampSamples == 0) v->currentPan = target;
    } else if (v->currentPan != target) {
        v->panRampStep = (target - v->currentPan) / e->volRampSamples;
        v->panRampSamples = e->volRampSamples - 1;
        v->currentPan += v->panRampStep;
    }
    if (wrap) {
        if (v->currentPan < 0) v->currentPan += 512;
        else if (v->currentPan >= 512) v->currentPan -= 512;
    }
    return v->currentPan;
}

void te_advance_volume_ramp(TaudEngine *e, TaudVoice *v, double div)
{
    double target = (v->rowVolume / div) * (v->channelVolume / div);
    if (v->ctlOn) target *= v->ctlGain;
    if (v->snapMixVolume) {
        v->currentMixVolume = target;
        v->volRampSamples = 0;
        v->volRampStep = 0.0;
        v->snapMixVolume = false;
        return;
    }
    if (v->volRampSamples > 0) {
        v->currentMixVolume += v->volRampStep;
        v->volRampSamples--;
        if (v->volRampSamples == 0) v->currentMixVolume = target;
    } else if (v->currentMixVolume != target) {
        v->volRampStep = (target - v->currentMixVolume) / e->volRampSamples;
        v->volRampSamples = e->volRampSamples - 1;
        v->currentMixVolume += v->volRampStep;
    }
}

/* Per-sample fadeout glide (sampler.js advanceFadeout): walk fadeoutMix down
 * the slope the tick set, never below the tick's own multiplier — where the
 * glide ends, and what makes a reset to 1 land at once. */
double te_advance_fadeout(TaudVoice *v)
{
    double m = v->fadeoutMix + v->fadeoutMixStep;
    v->fadeoutMix = m > v->fadeoutVolume ? m : v->fadeoutVolume;
    return v->fadeoutMix;
}

/* One frame of a song-level gain's glide (sampler.js ByteGlide.fill, a frame
 * at a time): over the volume ramp, re-aimed whenever the value moves. */
double te_byte_glide_next(const TaudEngine *e, TaudByteGlide *g, int target)
{
    if (isnan(g->cur)) { g->cur = target; g->aim = target; g->left = 0; }
    if (target != g->aim) {
        g->aim = target;
        g->step = (target - g->cur) / e->volRampSamples;
        g->left = e->volRampSamples;
    }
    if (g->left > 0) {
        g->left--;
        g->cur = g->left == 0 ? target : g->cur + g->step;
    }
    return g->cur;
}

/* Per-sample glide of a voice's lane fader (sampler.js advanceFaderRamp). */
double te_advance_fader_ramp(const TaudEngine *e, TaudVoice *v, int target)
{
    if (isnan(v->faderCur)) {
        v->faderCur = target; v->faderAim = target; v->faderLeft = 0;
        return target;
    }
    if (target != v->faderAim) {
        v->faderAim = target;
        v->faderStep = (target - v->faderCur) / e->volRampSamples;
        v->faderLeft = e->volRampSamples;
    }
    if (v->faderLeft > 0) {
        v->faderLeft--;
        v->faderCur = v->faderLeft == 0 ? target : v->faderCur + v->faderStep;
    }
    return v->faderCur;
}

/* Per-sample glide of a voice's elevation (sampler.js advanceElevRamp). */
double te_advance_elev_ramp(const TaudEngine *e, TaudVoice *v, double target)
{
    if (isnan(v->elevCur)) {
        v->elevCur = target; v->elevAim = target; v->elevLeft = 0;
        return target;
    }
    if (target != v->elevAim) {
        v->elevAim = target;
        v->elevStep = (target - v->elevCur) / e->volRampSamples;
        v->elevLeft = e->volRampSamples;
    }
    if (v->elevLeft > 0) {
        v->elevLeft--;
        v->elevCur = v->elevLeft == 0 ? target : v->elevCur + v->elevStep;
    }
    return v->elevCur;
}

/* One point of a voice's sample, modifications and all (wasm_parts.c). */
double te_read_sample_point(TaudEngine *e, TaudVoice *v, TaudInst *inst, int idx,
                            int sampleLen, int binMax, uint32_t basePtr)
{
    return read_sample_point(e, v, inst, idx, sampleLen, binMax, basePtr);
}
