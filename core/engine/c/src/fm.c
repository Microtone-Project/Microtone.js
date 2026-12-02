/* FM operator racks — Metainstrument type 4 — port of fm.js.
 *
 * An operator may also be a low-meta instrument — an OPL channel or a PSG
 * pair — which is a generator rather than a waveform to read at an offset:
 * the modulation goes into the phase of what the channel outputs.
 *
 * A rig lives inside the voice that owns it (voice.rigStore): in the JS every
 * rig belongs to exactly one voice, is created by that voice's trigger (or by
 * a ghost's clone), and dies when the voice drops it, so embedding is exact. */

#include <string.h>

#include "taud_internal.h"

void te_fm_rig_init(TaudFmRig *rig, int count)
{
    memset(rig, 0, sizeof *rig);
    rig->count = count;
}

/* The rack's non-voice state onto a fresh rig: algorithm, gains, feedback taps. */
void te_fm_rig_clone(TaudFmRig *dst, const TaudFmRig *src)
{
    int k;
    te_fm_rig_init(dst, src->count);
    dst->program = src->program;
    dst->programLen = src->programLen;
    for (k = 0; k < src->count; k++) {
        dst->gain[k] = src->gain[k];
        dst->last[k] = src->last[k];
        dst->opGain[k] = src->opGain[k];
        dst->held[k] = src->held[k];
        dst->band[k] = src->band[k];
    }
    dst->summed = src->summed;
    dst->shared = src->shared;
    dst->allSummed = src->allSummed;
    dst->summedHeld = src->summedHeld;
    /* …and where the low-pass stands, so the copy carries on mid-wave. */
    memcpy(dst->dec, src->dec, sizeof dst->dec);
}

void te_fm_referenced_operators(const uint16_t *program, int len, int count, uint8_t *used)
{
    int i;
    memset(used, 0, (size_t)count);
    if (program == NULL) return;
    for (i = 0; i < len; i++) {
        int w = program[i], cls, k;
        if (w >= FM_WORD_OP) continue;
        cls = w & ~FM_INDEX_MASK;
        if (cls != FM_WORD_OSC && cls != FM_WORD_MOD) continue;
        k = w & FM_INDEX_MASK;
        if (k < count) used[k] = 1;
    }
}

/* Random phase (byte 0 bit 2 of the rack, spec §5.5.1): the rack starts a
 * random fraction of one period of the struck note into its sound — u drawn
 * once a trigger, uniform in [0, 1), the period the note's at the song's
 * tuning. It is a shift in TIME of the whole patch, not a phase of its own for
 * each operator: every operator moves by its own playback rate times the same
 * span, so the operators keep their places against each other and the rack
 * sounds the timbre it always had, only not starting from the same point of
 * it on every note. An operator moves only when it reads a loop from inside
 * it (a one-shot or a lead-in before the loop is a sound with a beginning,
 * not a cycle), folded as that loop plays; a chip operator keeps the phase its
 * chip keys on with. */
void te_fm_random_phase(TaudEngine *e, TaudFmRig *rig, double noteVal)
{
    double span = (e->rate / (te_note_val_to_freq_hz(noteVal) * e->tuningRatio)) * te_random(e);
    int k;
    for (k = 0; k < rig->count; k++) {
        TaudVoice *v = rig->voices[k];
        int mode, ls, le, len;
        double adv, t;
        if (v == NULL || !v->active || v->opl != NULL || v->psg != NULL) continue;
        mode = v->activeLoopMode & 3;
        ls = v->activeSampleLoopStart;
        le = v->activeSampleLoopEnd;
        len = le - ls;
        if ((mode != 1 && mode != 2) || len <= 0 || v->samplePos < ls || v->samplePos >= le) continue;
        adv = span * te_compute_playback_rate(e, v, v->noteVal, e->tuningRatio);
        if (!(adv > 0.0)) continue;
        if (mode == 1) {
            v->samplePos = ls + fmod(v->samplePos - ls + adv, len);
        } else {
            /* A ping-pong loop: out to its end and back is one lap. */
            t = fmod(v->samplePos - ls + adv, 2.0 * len);
            if (t < len) {
                v->samplePos = ls + t;
            } else {
                v->samplePos = le - (t - len);
                v->forward = false;
            }
        }
    }
}

void te_fm_seed_gains(TaudFmRig *rig, const TaudMeta *meta)
{
    int k;
    for (k = 0; k < rig->count && k < meta->count; k++) {
        rig->gain[k] = META_MIX_GAIN[meta->layers[k].mixOctet & 0xff];
    }
}

static double fm_cycle_frames(const TaudVoice *v)
{
    int span = v->activeSampleLoopEnd - v->activeSampleLoopStart;
    if ((v->activeLoopMode & 3) != 0 && span > 0) return span;
    return imax(v->activeSampleLength, 1);
}

/* An OPL operator's value at output frame `frame`, read with `offset` cycles
 * of phase modulation (one cycle = 1024 of the chip's phase steps), at unity
 * volume. A channel that has rung out ends its operator. */
static double fm_chip_operator(TaudEngine *e, TaudVoice *v, int64_t frame, double offset)
{
    TaudOplState *st = v->opl;
    double s;
    st->pm = offset == 0 ? 0 : js_round(offset * 1024);
    s = te_opl_render(e, st, frame, v->currentPlaybackRate, 1.0, v->keyOff);
    st->pm = 0;
    if (!te_opl_channel_alive(st)) v->active = false;
    return s;
}

/* A PSG operator, read the same way: one cycle of the oscillator a cycle. */
static double fm_psg_operator(TaudEngine *e, TaudVoice *v, int64_t frame, double offset)
{
    TaudPsgState *st = v->psg;
    double s;
    st->pm = offset == 0 ? 0 : fmod(js_round((offset - floor(offset)) * 4294967296.0), 4294967296.0);
    s = te_psg_render(e, st, frame, v->currentPlaybackRate, v->keyOff);
    st->pm = 0;
    if (!te_psg_channel_alive(st)) v->active = false;
    return s;
}

/* One operator's value at sub-step `sub` of the `n` its rack takes this
 * output frame (n = 1: the rack runs at the engine's rate, and this is the
 * whole of the frame). */
static double fm_eval_operator(TaudEngine *e, TaudFmRig *rig, int k, int interpMode, double spt, double offset,
                               int64_t frame, int sub, int n)
{
    TaudVoice *v;
    TaudInst *inst;
    double frames, s, g, out;
    if (rig->done[k] != 0) return rig->cur[k];
    rig->done[k] = 1;
    v = rig->voices[k];
    if (v == NULL || !v->active) { rig->cur[k] = 0.0; return 0.0; }
    inst = &e->instruments[v->instrumentId];
    if (v->opl != NULL || v->psg != NULL) {
        /* A chip runs on its own clock, a sample of it an output frame: read
         * on the frame's first sub-step, with the modulation that sub-step
         * brings, and held for the rest. */
        if (sub == 0) {
            rig->held[k] = v->opl != NULL ? fm_chip_operator(e, v, frame, offset) : fm_psg_operator(e, v, frame, offset);
        }
        s = rig->held[k];
    } else {
        frames = offset == 0 ? 0 : offset * fm_cycle_frames(v);
        s = n == 1 ? te_fetch_tracker_sample(e, v, inst, interpMode, frames)
                   : te_fetch_operator_sub(e, v, inst, interpMode, frames, n, sub == n - 1);
    }
    g = rig->gain[k];
    if (k != 0) {
        /* Its filter runs at the rack's rate (its coefficients are made for
         * it: voice.filterOversample); everything that shapes its LEVEL moves
         * once an output frame, on the first sub-step, and holds. */
        s = te_apply_voice_filter_self(v, s);
        if (sub == 0) {
            double effEnvVol;
            te_advance_filter_glide(e, v);
            v->envVolMix += v->envVolStep;
            effEnvVol = v->hasVolEnv && v->volEnvOn ? v->envVolMix : 1.0;
            te_advance_volume_ramp(e, v, e->volDiv);
            g *= effEnvVol * te_advance_fadeout(v) * v->activeAttenGain * (inst->instGlobalVolume / 255.0);
            if (v->rampOutSamples > 0) {
                g *= v->rampOutGain;
                v->rampOutGain -= v->rampOutStep;
                v->rampOutSamples--;
                if (v->rampOutSamples == 0) v->active = false;
            }
            if (v->attackRampSamples > 0) {
                int elapsed = e->attackRampSamples - v->attackRampSamples;
                g *= 0.5 - 0.5 * js_cos((3.141592653589793 * elapsed) / e->attackRampSamples);
                v->attackRampSamples--;
            }
            rig->opGain[k] = g;
        } else {
            g = rig->opGain[k];
        }
        /* The rate it reads at moves once a frame too, and AFTER the frame's
         * last sub-step: every sub-step of a frame steps by the same rate, as
         * operator 0's do (the mixer moves that one, after the rack has run). */
        if (sub == n - 1) te_advance_pitch_ramp(e, v, spt);
    }
    out = s * g;
    rig->cur[k] = out;
    return out;
}

/* Summed operators (spec §5.5.1 "Summed operators"). What a value on the
 * algorithm's stack is made of: SUMMED operators that reach it only through
 * additions, negations and products with the shared principal (`s`, a mask);
 * a term of the shared principal alone (`h`); anything else (`x`). */
typedef struct {
    uint32_t s;
    bool h, x;
} FmTerm;

/* The operators of a program that may be read at the engine's rate and added
 * after the low-pass: the rack's value must split as F(fast, summed) =
 * F(fast, 0) + F(0, summed) with the principal kept in both, so a summed
 * operator modulates nothing, is modulated by nothing, has no feedback tap,
 * and is multiplied only by the shared principal; and no term of the
 * principal alone may reach the result, or both halves would carry it. An
 * operator that breaks a rule is taken out and the program read again. */
uint32_t te_fm_summed_candidates(const uint16_t *program, int len, int count)
{
    FmTerm st[FM_STACK_MAX + 2];
    uint8_t used[FM_MAX_OPERATORS];
    uint32_t cand = 0, viol;
    bool sharedPrincipal = te_fm_principal_is_dsp(program, len);
    int k;
    if (program == NULL || count <= 0) return 0;
    if (count > FM_MAX_OPERATORS) count = FM_MAX_OPERATORS;
    te_fm_referenced_operators(program, len, count, used);
    for (k = 0; k < count; k++) if (used[k] != 0) cand |= 1u << k;
    if (sharedPrincipal) cand &= ~1u;
    while (cand != 0) {
        int sp = 0, i;
        viol = 0;
        for (i = 0; i < len; i++) {
            int w = program[i], cls;
            if (w >= FM_WORD_OP) {
                switch (w) {
                case FMOP_ADD:
                    if (sp >= 2) {
                        FmTerm b = st[--sp];
                        st[sp - 1].s |= b.s; st[sp - 1].h = st[sp - 1].h || b.h; st[sp - 1].x = st[sp - 1].x || b.x;
                    }
                    break;
                case FMOP_MUL:
                    if (sp >= 2) {
                        FmTerm b = st[--sp], a = st[sp - 1], r;
                        if (a.s != 0 && (b.s != 0 || b.x)) viol |= a.s;
                        if (b.s != 0 && (a.s != 0 || a.x)) viol |= b.s;
                        r.s = (b.h ? a.s : 0) | (a.h ? b.s : 0);
                        r.h = a.h && b.h;
                        r.x = a.x || b.x;
                        st[sp - 1] = r;
                    }
                    break;
                case FMOP_DUP:
                    if (sp >= 1 && sp < FM_STACK_MAX) { st[sp] = st[sp - 1]; sp++; }
                    break;
                case FMOP_SWAP:
                    if (sp >= 2) { FmTerm b = st[sp - 1]; st[sp - 1] = st[sp - 2]; st[sp - 2] = b; }
                    break;
                default:   /* NEG keeps what a value is made of */
                    break;
                }
                continue;
            }
            k = w & FM_INDEX_MASK;
            if (k >= count) continue;
            cls = w & ~FM_INDEX_MASK;
            if (cls == FM_WORD_FB) {
                viol |= cand & (1u << k);
                if (sp < FM_STACK_MAX) { st[sp].s = 0; st[sp].h = false; st[sp].x = true; sp++; }
                continue;
            }
            if (cls == FM_WORD_MOD && sp > 0) {
                FmTerm m = st[--sp];
                viol |= m.s | (cand & (1u << k));
            }
            if (sp < FM_STACK_MAX) {
                st[sp].s = (cand & (1u << k)) != 0 ? 1u << k : 0;
                st[sp].h = sharedPrincipal && k == 0;
                st[sp].x = st[sp].s == 0 && !st[sp].h;
                sp++;
            }
        }
        if (sp > 0 && st[sp - 1].h) return 0;
        if ((viol & cand) == 0) break;
        cand &= ~viol;
    }
    return cand;
}

/* Choose this note's summed operators: the program's candidates whose
 * sample is a cycle that stays clear of the engine's Nyquist frequency at
 * the note's pitch (te_fm_operator_band). Their filters run at the engine's
 * rate. Called by the trigger once the operators are struck. */
void te_fm_choose_summed(TaudEngine *e, TaudFmRig *rig)
{
    uint32_t cand;
    int k;
    rig->summed = 0;
    rig->shared = 0;
    rig->allSummed = false;
    if (e->fmOversample <= 1 || rig->program == NULL) return;
    cand = te_fm_summed_candidates(rig->program, rig->programLen, rig->count);
    if (cand == 0) return;
    if (te_fm_principal_is_dsp(rig->program, rig->programLen)) rig->shared = 1u;
    for (k = 0; k < rig->count; k++) {
        TaudVoice *v = rig->voices[k];
        double band;
        if ((cand & (1u << k)) == 0 || v == NULL || !v->active) continue;
        band = te_fm_operator_band(e, v, &e->instruments[v->instrumentId]);
        if (!(band >= 0.0) || band * te_compute_playback_rate(e, v, v->noteVal, e->tuningRatio) >= FM_SUMMED_LIMIT) continue;
        rig->band[k] = band;
        rig->summed |= 1u << k;
        if (k != 0) {
            v->filterOversample = 1;
            v->filterCutoffCached = -1;
            v->filterResonanceCached = -1;
        }
    }
    /* Nothing left at the rack's rate: the rack runs once a frame. */
    rig->allSummed = rig->summed != 0;
    for (k = 0; k < rig->count; k++) {
        if (rig->voices[k] != NULL && ((rig->summed | rig->shared) & (1u << k)) == 0) rig->allSummed = false;
    }
}

/* Run the rack's algorithm once: one sub-step, or (`summedPass`) the summed
 * operators alone at the engine's rate, every other operator and feedback
 * tap reading 0 and the shared principal what its last sub-step read (or,
 * when every operator is summed and there was no sub-step, its own read). */
static double fm_run_program(TaudEngine *e, TaudFmRig *rig, int interpMode, double spt, int64_t frame, int sub, int n,
                             uint32_t summed, bool summedPass)
{
    const uint16_t *prog = rig->program;
    double *stack = rig->stack;
    int sp = 0, i, k;
    memset(rig->done, 0, sizeof rig->done);

    for (i = 0; i < rig->programLen; i++) {
        int w = prog[i], cls;
        double offset;
        if (w >= FM_WORD_OP) {
            switch (w) {
            case FMOP_ADD:
                if (sp >= 2) { double b = stack[--sp]; stack[sp - 1] += b; }
                break;
            case FMOP_MUL:
                if (sp >= 2) { double b = stack[--sp]; stack[sp - 1] *= b; }
                break;
            case FMOP_NEG:
                if (sp >= 1) stack[sp - 1] = -stack[sp - 1];
                break;
            case FMOP_DUP:
                if (sp >= 1 && sp < FM_STACK_MAX) { stack[sp] = stack[sp - 1]; sp++; }
                break;
            case FMOP_SWAP:
                if (sp >= 2) { double b = stack[sp - 1]; stack[sp - 1] = stack[sp - 2]; stack[sp - 2] = b; }
                break;
            default:
                break;
            }
            continue;
        }
        k = w & FM_INDEX_MASK;
        if (k >= rig->count) continue;
        cls = w & ~FM_INDEX_MASK;
        if (cls == FM_WORD_FB) {
            if (sp < FM_STACK_MAX) stack[sp++] = summedPass ? 0.0 : rig->last[k];
            continue;
        }
        offset = cls == FM_WORD_MOD && sp > 0 ? stack[--sp] : 0.0;
        if (sp < FM_STACK_MAX) {
            double val;
            if ((summed & (1u << k)) == 0) {
                val = !summedPass ? fm_eval_operator(e, rig, k, interpMode, spt, offset, frame, sub, n)
                    : (rig->shared & (1u << k)) == 0 ? 0.0
                    : rig->allSummed ? fm_eval_operator(e, rig, k, interpMode, spt, 0.0, frame, 0, 1)
                    : rig->cur[k];
            } else if (!summedPass) {
                val = 0.0;
            } else {
                /* Above 0.45 of the engine's rate it fades out by 0.5, where
                 * the rack's own low-pass would have taken it. A ghost's
                 * rack keeps the mask but not an operator that had already
                 * stopped (ghost_rig): that one reads 0. */
                const TaudVoice *ov = rig->voices[k];
                double f = ov != NULL ? rig->band[k] * ov->currentPlaybackRate : 0.0;
                val = fm_eval_operator(e, rig, k, interpMode, spt, 0.0, frame, 0, 1);
                if (f > 0.45) val *= f >= 0.5 ? 0.0 : (0.5 - f) * 20.0;
            }
            stack[sp++] = val;
        }
    }

    if (!summedPass) for (k = 0; k < rig->count; k++) if (rig->done[k] != 0) rig->last[k] = rig->cur[k];
    return sp > 0 ? stack[sp - 1] : 0.0;
}

/* The rack's value for one output sample: its algorithm run at the rack's own
 * rate — e->fmOversample times the engine's — through the low-pass that
 * brings it down, read on the frame's last sub-step (spec §5.5.1, "The
 * rack's own rate"). At a factor of 1 the algorithm's value IS the sample. */
double te_render_fm_voice(TaudEngine *e, TaudVoice *voice, int interpMode, double spt, int64_t frame)
{
    TaudFmRig *rig = voice->fmRig;
    int n = e->fmOversample, s;
    uint32_t summed;
    double y = 0.0;
    if (rig->program == NULL) return 0.0;
    if (n <= 1) return fm_run_program(e, rig, interpMode, spt, frame, 0, 1, 0, false);
    /* Summed operators are read once a frame and added after the low-pass…
     * only the default interpolation reads them (another runs the whole rack
     * at its own rate). */
    summed = interpMode == INTERP_DEFAULT ? rig->summed : 0;
    if (summed == 0 || !rig->allSummed) {
        for (s = 0; s < n; s++) {
            y = te_fm_decimate(e, rig->dec, fm_run_program(e, rig, interpMode, spt, frame, s, n, summed, false));
        }
    }
    if (summed != 0) {
        /* …a frame late: the low-pass delays what goes through it by a
         * frame, near enough (its group delay at 0 Hz is 0.987 of one at
         * 4×), so the two halves keep their places against each other. */
        y += rig->summedHeld;
        rig->summedHeld = fm_run_program(e, rig, interpMode, spt, frame, 0, 1, summed, true);
    }
    return y;
}

/* True when operator 0 is a DSP-ONLY principal (fmPrincipalIsDsp): the
 * program ends by multiplying everything above it by operator 0 (`$0000
 * $FF01`) and names it nowhere else — the layout an editor's Easy Mode
 * writes, and what `S $Apsd` counts its operators past (§5.5.1). */
bool te_fm_principal_is_dsp(const uint16_t *program, int len)
{
    int i;
    if (program == NULL || len < 3 || program[len - 1] != FMOP_MUL || program[len - 2] != FM_WORD_OSC) return false;
    for (i = 0; i < len - 2; i++) {
        int w = program[i];
        if (w < FM_WORD_OP && (w & FM_INDEX_MASK) == 0) return false;
    }
    return true;
}

/* S $Apsd on a rack (fmSetOperatorVibrato): operator p's auto-vibrato speed
 * and depth, s × 17 and d × 17, for the note now sounding. p counts the
 * oscillators — from entry 1 when the principal is DSP-only, else from 0. An
 * operator that is not sounding this note, or past the rack's end, takes
 * nothing. */
void te_fm_set_operator_vibrato(TaudFmRig *rig, int p, int s, int d)
{
    int k = te_fm_principal_is_dsp(rig->program, rig->programLen) ? p + 1 : p;
    TaudVoice *v = k < rig->count ? rig->voices[k] : NULL;
    if (v == NULL) return;
    v->activeVibratoSpeed = s * 17;
    v->activeVibratoDepth = d * 17;
    v->vibratoOwn = true;
}

/* Detach and silence every operator the foreground voice of lane `vi` drives. */
void te_drop_fm_operators(TaudEngine *e, int vi)
{
    TaudVoice *fg = &e->voices[vi];
    int i;
    for (i = e->bgCount - 1; i >= 0; i--) {
        TaudVoice *bg = e->bg[i];
        if (bg->fmOperator && bg->fmParent == fg) {
            bg->active = false;
            bg->fmOperator = false;
            bg->fmParent = NULL;
            bg->isLayerChild = false;
            te_bg_remove_at(e, i);
        }
    }
}
