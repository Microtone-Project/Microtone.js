/* Envelope walkers — port of envelope.js.
 *  - advancePfRole SKIPS zero-duration nodes, stopping at a sustain/loop
 *    boundary or maxIdx; seedPfRole settles the note-on seed past them.
 *  - the vol/pan walker FREEZES on zero-offset nodes (IT terminator). */

#include "taud_internal.h"

#define MAX_IDX 24

/* A 25-node envelope indexed by a node number. LOOP/SUSTAIN words can name
 * nodes up to 31; the JS throws on those (the array has 25 entries), so any
 * reading here is ours to choose — the last node — and every index a file the
 * JS can play produces reads exactly what it reads. */
#define NODE(env, i) ((env)[(i) > MAX_IDX ? MAX_IDX : (i)])

/* Resolve the active wrap region from LOOP and SUSTAIN words + key state.
 * range[1] = -1 when no wrap. */
static void resolve_env_wrap(int loopWord, int sustainWord, bool keyOff, int range[2])
{
    bool susB = ((sustainWord >> 5) & 1) != 0;
    bool loopB = ((loopWord >> 5) & 1) != 0;
    if (susB && !keyOff) {
        range[0] = (sustainWord >> 8) & 0x1f;
        range[1] = sustainWord & 0x1f;
    } else if (loopB) {
        range[0] = (loopWord >> 8) & 0x1f;
        range[1] = loopWord & 0x1f;
    } else {
        range[0] = -1;
        range[1] = -1;
    }
}

/* A node's volume out of the voice's full scale: 63, or 255 when the
 * instrument's byte 14 bit 6 says its envelopes are 8-bit (§7.2). Divided by
 * the integer, never multiplied by a reciprocal, as the reference does. */
static inline double vol_of(const TaudVoice *v, int value)
{
    return dmin(dmax(value / (double)v->activeVolEnvMax, 0.0), 1.0);
}

static void jump_to_sustain_end(TaudVoice *v)
{
    int sus = v->activeVolEnvSustain, susEnd;
    if (((sus >> 5) & 1) == 0) return;
    susEnd = sus & 0x1f;
    if (v->envIndex >= susEnd) return;
    v->envIndex = susEnd;
    v->envTimeSec = 0.0;
    v->envVolume = vol_of(v, NODE(v->activeVolEnv, susEnd).value);
}

void te_apply_key_lift(TaudVoice *v, const TaudInst *inst)
{
    if (!inst_nna_key_lift(inst)) return;
    jump_to_sustain_end(v);
}

void te_force_key_lift(TaudVoice *v) { jump_to_sustain_end(v); }

/* A ONE-SHOT sample (loop mode 3) plays to its end whatever the key does
 * (engine spec §8.2): a key-off — the pattern's, a delayed one, S $Dxny's
 * key-off and release actions, a New Note Action's note-off, a layer
 * parent's, an audition's — passes it by, so neither its envelopes nor its
 * fadeout release. A note cut, a note fade and a duplicate check still end it.
 * Only a voice playing a sample of its own: a chip or formant voice, an FM
 * rack and a layered parent take their key-offs as before. */
bool te_plays_through_key_off(const TaudEngine *e, const TaudVoice *v)
{
    return (v->activeLoopMode & 3) == 3 && v->opl == NULL && v->psg == NULL &&
           v->formant == NULL && v->fmRig == NULL && !v->fmOperator &&
           !inst_is_meta(&e->instruments[v->instrumentId]);
}

/* A key-off reaching voice v: held while the lane's sustain pedal is down
 * (control.c), else te_key_off_now. Returns whether it was released. */
bool te_key_off(TaudEngine *e, TaudVoice *v, bool force)
{
    if (te_ctl_hold(e, v, force)) return false;
    return te_key_off_now(e, v, force);
}

/* …past the pedal: released (and the sustain lifted as its instrument's NNA
 * byte says, or always when `force`), unless it plays through. */
bool te_key_off_now(TaudEngine *e, TaudVoice *v, bool force)
{
    /* A key-off lets the note go — one that plays through it too (§9.22). */
    if (v->relArmed) te_release_fire(e, v);
    if (te_plays_through_key_off(e, v)) return false;
    v->keyOff = true;
    if (force) te_force_key_lift(v);
    else te_apply_key_lift(v, &e->instruments[v->instrumentId]);
    return true;
}

/* Whether a wrap ending on node `end` turns the playhead round now: on the tick
 * after it came to a node at the wrap's end OR PAST IT — a note let go behind its
 * regular loop goes back into it — and only then, so one let go between two such
 * nodes runs on to the next first (IT_MUSIC.ASM UpdateEnvelope). */
static inline bool env_turns(int idx, int end, double timeSec, double tickSec)
{
    return idx >= end && timeSec < tickSec;
}

/* Whether voice v fades out now. A note fade always does; a key-off does at
 * once, unless the instrument's fade-out WAITS (byte 173 bit 5), which is
 * Impulse Tracker's rule (IT_MUSIC.ASM UpdateVolumeEnvelope): then a volume
 * envelope that runs, and has no regular loop to go round for ever, is played to
 * its last node first, and there the note fades whether or not it was let go.
 * Read from where the envelope stands, so one put back stops the fade. */
bool te_fading(const TaudVoice *v)
{
    if (v->noteFading) return true;
    if (!v->fadeWaits || !v->hasVolEnv || !v->volEnvOn || ((v->activeVolEnvLoop >> 5) & 1) != 0) return v->keyOff;
    if (!v->keyOff && ((v->activeVolEnvSustain >> 5) & 1) != 0) return false;
    return v->envIndex >= MAX_IDX || minifloat_to_double(NODE(v->activeVolEnv, v->envIndex).offset) == 0.0;
}

/* Volume + pan envelope advance (once per tick). */
void te_advance_envelope(TaudEngine *e, TaudVoice *v, double tickSec)
{
    const TaudEnvPoint *volEnv = v->activeVolEnv;
    const TaudEnvPoint *panEnv;
    int w[2], pStart, pEnd;
    bool pWrapping;

    if (v->hasVolEnv && v->volEnvOn) {
        int wStart, wEnd;
        bool wrapping;
        v->envVolWas = v->envVolume;
        resolve_env_wrap(v->activeVolEnvLoop, v->activeVolEnvSustain, v->keyOff, w);
        wStart = w[0];
        wEnd = w[1];
        wrapping = wStart >= 0;

        if (wrapping && env_turns(v->envIndex, wEnd, v->envTimeSec, tickSec)) {
            if (v->envIndex != wStart) {        /* (a wrap onto itself holds) */
                v->envTimeSec = 0.0;
                v->envIndex = wStart;
            }
            v->envVolume = vol_of(v, NODE(volEnv, v->envIndex).value);
        } else if (v->envIndex >= MAX_IDX) {
            int vEnd = NODE(volEnv, MAX_IDX).value;
            v->envVolume = vol_of(v, vEnd);
            if (vEnd == 0 && !wrapping) te_start_ramp_out(e, v);
        } else {
            double vOffset = minifloat_to_double(NODE(volEnv, v->envIndex).offset);
            int vCurValue = NODE(volEnv, v->envIndex).value;
            if (vOffset == 0.0) {
                v->envVolume = vol_of(v, vCurValue);
                if (vCurValue == 0 && !wrapping) te_start_ramp_out(e, v);
            } else {
                v->envTimeSec += tickSec;
                if (v->envTimeSec >= vOffset) {
                    v->envTimeSec -= vOffset;
                    v->envIndex = imin(v->envIndex + 1, MAX_IDX);
                    v->envVolume = vol_of(v, NODE(volEnv, v->envIndex).value);
                } else {
                    double cur = vol_of(v, vCurValue);
                    double nxt = vol_of(v, NODE(volEnv, imin(v->envIndex + 1, MAX_IDX)).value);
                    v->envVolume = cur + (nxt - cur) * (v->envTimeSec / vOffset);
                }
            }
        }
    }

    if (!v->hasPanEnv || !v->panEnvOn) return;
    v->envPanWas = v->envPan;
    panEnv = v->activePanEnv;
    resolve_env_wrap(v->activePanEnvLoop, v->activePanEnvSustain, v->keyOff, w);
    pStart = w[0];
    pEnd = w[1];
    pWrapping = pStart >= 0;

    if (pWrapping && env_turns(v->envPanIndex, pEnd, v->envPanTimeSec, tickSec)) {
        if (v->envPanIndex != pStart) {
            v->envPanTimeSec = 0.0;
            v->envPanIndex = pStart;
        }
        v->envPan = NODE(panEnv, v->envPanIndex).value / 255.0;
    } else if (v->envPanIndex >= MAX_IDX) {
        v->envPan = NODE(panEnv, MAX_IDX).value / 255.0;
    } else {
        double pOffset = minifloat_to_double(NODE(panEnv, v->envPanIndex).offset);
        if (pOffset == 0.0) {
            v->envPan = NODE(panEnv, v->envPanIndex).value / 255.0;
        } else {
            v->envPanTimeSec += tickSec;
            if (v->envPanTimeSec >= pOffset) {
                v->envPanTimeSec -= pOffset;
                v->envPanIndex = imin(v->envPanIndex + 1, MAX_IDX);
                v->envPan = NODE(panEnv, v->envPanIndex).value / 255.0;
            } else {
                double cur = NODE(panEnv, v->envPanIndex).value / 255.0;
                double nxt = NODE(panEnv, imin(v->envPanIndex + 1, MAX_IDX)).value / 255.0;
                v->envPan = cur + (nxt - cur) * (v->envPanTimeSec / pOffset);
            }
        }
    }
}

/* Generic 25-node walk shared by pitch and filter envelopes. */
static double advance_pf_role(const TaudEnvPoint *env, int loopWord, int susWord, bool keyOff,
                              double tickSec, int *idxBox, double *timeBox)
{
    int w[2], susStart, susEnd, idx;
    bool susOn;
    double offset;
    resolve_env_wrap(loopWord, susWord, keyOff, w);
    susStart = w[0];
    susEnd = w[1];
    susOn = susStart >= 0;
    idx = *idxBox;
    if (susOn && env_turns(idx, susEnd, *timeBox, tickSec)) {
        if (idx != susStart) { *timeBox = 0.0; *idxBox = idx = susStart; }
        return NODE(env, idx).value / 255.0;
    }
    if (idx >= MAX_IDX) return NODE(env, MAX_IDX).value / 255.0;
    while (idx < MAX_IDX && !(susOn && idx >= susEnd) && minifloat_to_double(NODE(env, idx).offset) == 0.0) idx++;
    if (susOn && idx >= susEnd && (idx != *idxBox || minifloat_to_double(NODE(env, idx).offset) == 0.0)) {
        if (idx != susStart) { *timeBox = 0.0; idx = susStart; }
        *idxBox = idx;
        return NODE(env, idx).value / 255.0;
    }
    *idxBox = idx;
    if (idx >= MAX_IDX) return NODE(env, MAX_IDX).value / 255.0;
    offset = minifloat_to_double(NODE(env, idx).offset);
    *timeBox += tickSec;
    if (*timeBox >= offset) {
        *timeBox -= offset;
        idx = imin(idx + 1, MAX_IDX);
        *idxBox = idx;
        return NODE(env, idx).value / 255.0;
    }
    {
        double cur = NODE(env, idx).value / 255.0;
        double nxt = NODE(env, imin(idx + 1, MAX_IDX)).value / 255.0;
        return cur + (nxt - cur) * (*timeBox / offset);
    }
}

double te_seed_pf_role(const TaudEnvPoint *env, int loopWord, int susWord, int *idxOut, double *timeOut)
{
    *idxOut = 0;
    *timeOut = 0.0;
    return advance_pf_role(env, loopWord, susWord, false, 0.0, idxOut, timeOut);
}

void te_advance_pitch_envelope(TaudVoice *v, double tickSec)
{
    if (!v->hasPitchEnv || !v->pitchEnvOn) return;
    v->envPitchWas = v->envPitchValue;
    v->envPitchValue = advance_pf_role(v->activePitchEnv, v->activePitchEnvLoop,
        v->activePitchEnvSustain, v->keyOff, tickSec, &v->envPitchIndex, &v->envPitchTimeSec);
}

void te_advance_filter_envelope(TaudVoice *v, double tickSec)
{
    if (!v->hasFilterEnv || !v->filterEnvOn) return;
    v->envFilterWas = v->envFilterValue;
    v->envFilterValue = advance_pf_role(v->activeFilterEnv, v->activeFilterEnvLoop,
        v->activeFilterEnvSustain, v->keyOff, tickSec, &v->envFilterIndex, &v->envFilterTimeSec);
}

double te_env_elapsed(const TaudEnvPoint *env, int idx, double timeSec)
{
    int i;
    for (i = 0; i < idx && i < MAX_IDX; i++) timeSec += minifloat_to_double(NODE(env, i).offset);
    return timeSec;
}

void te_env_seat(const TaudEnvPoint *env, double sec, int *idx, double *timeSec)
{
    int i = 0;
    while (i < MAX_IDX) {
        double span = minifloat_to_double(NODE(env, i).offset);
        if (span == 0.0) { sec = 0.0; break; }      /* the last node: it stays there */
        if (sec < span) break;
        sec -= span;
        i++;
    }
    *idx = i;
    *timeSec = i < MAX_IDX ? sec : 0.0;
}

/* The level between node idx and the next, timeSec into it. */
static double env_between(const TaudEnvPoint *env, int idx, double timeSec)
{
    double span = minifloat_to_double(NODE(env, idx).offset), cur = NODE(env, idx).value;
    if (idx >= MAX_IDX || span == 0.0) return cur;
    return cur + (NODE(env, idx + 1).value - cur) * (timeSec / span);
}

void te_env_seek(TaudVoice *v, const double sec[4])
{
    te_env_seat(v->activeVolEnv, sec[0], &v->envIndex, &v->envTimeSec);
    v->envVolume = dclamp(env_between(v->activeVolEnv, v->envIndex, v->envTimeSec) / (double)v->activeVolEnvMax, 0.0, 1.0);
    v->envVolMix = v->envVolume;
    v->envVolStep = 0.0;
    te_env_seat(v->activePanEnv, sec[1], &v->envPanIndex, &v->envPanTimeSec);
    v->envPan = env_between(v->activePanEnv, v->envPanIndex, v->envPanTimeSec) / 255.0;
    if (v->hasPitchEnv) {
        te_env_seat(v->activePitchEnv, sec[2], &v->envPitchIndex, &v->envPitchTimeSec);
        v->envPitchValue = env_between(v->activePitchEnv, v->envPitchIndex, v->envPitchTimeSec) / 255.0;
    }
    if (v->hasFilterEnv) {
        te_env_seat(v->activeFilterEnv, sec[3], &v->envFilterIndex, &v->envFilterTimeSec);
        v->envFilterValue = env_between(v->activeFilterEnv, v->envFilterIndex, v->envFilterTimeSec) / 255.0;
    }
}

/* The node an envelope ends on when nothing holds it. The volume and pan walker
 * freezes on the first node without a duration (§7.2); the pitch and filter
 * walker skips those (§7.3), so its last comes after the last that has one. */
static int env_last_node(const TaudEnvPoint *env, bool skips)
{
    int i;
    if (skips) {
        for (i = MAX_IDX; i > 0; i--) if (minifloat_to_double(NODE(env, i - 1).offset) != 0.0) break;
    } else {
        for (i = 0; i < MAX_IDX; i++) if (minifloat_to_double(NODE(env, i).offset) == 0.0) break;
    }
    return i;
}

/* `/` (note effects "/ $vvpp"): the playheads put on nodes, one past an
 * envelope's end on its last. Only the envelopes the voice has are moved, and
 * where of pitch and filter it has the one alone, that takes the pitch's node,
 * or the filter's where the pitch's is ENV_LEAVE. The key, the fade and the
 * wraps are as they were: from the node on the envelope runs by its own rules.
 *
 * What an envelope gave on the tick before is the node's too, so S $77…$7E in
 * the row's other slot stop it there, or let a stopped one go on from there. */
void te_env_place(const TaudEngine *e, TaudVoice *v, const int node[4])
{
    int pitch = node[2], filter = node[3];
    if (!(v->hasPitchEnv && v->hasFilterEnv)) pitch = filter = pitch != ENV_LEAVE ? pitch : filter;
    if (v->hasVolEnv && node[0] != ENV_LEAVE) {
        double tick = e->rate * 2.5 / TE_TICK_BPM(e);
        v->envIndex = imin(node[0], env_last_node(v->activeVolEnv, false));
        v->envTimeSec = 0.0;
        v->envVolume = v->envVolWas = vol_of(v, NODE(v->activeVolEnv, v->envIndex).value);
        /* A note that sounds glides to the node's level over the tick, as it
         * does between any two ticks' (§10.2); one struck on this row begins there. */
        if (v->snapMixVolume) v->envVolMix = v->envVolume;
        v->envVolStep = tick > 0.0 ? (v->envVolume - v->envVolMix) / tick : 0.0;
    }
    if (v->hasPanEnv && node[1] != ENV_LEAVE) {
        v->envPanIndex = imin(node[1], env_last_node(v->activePanEnv, false));
        v->envPanTimeSec = 0.0;
        v->envPan = v->envPanWas = NODE(v->activePanEnv, v->envPanIndex).value / 255.0;
    }
    if (v->hasPitchEnv && pitch != ENV_LEAVE) {
        v->envPitchIndex = imin(pitch, env_last_node(v->activePitchEnv, true));
        v->envPitchTimeSec = 0.0;
        v->envPitchValue = v->envPitchWas = NODE(v->activePitchEnv, v->envPitchIndex).value / 255.0;
    }
    if (v->hasFilterEnv && filter != ENV_LEAVE) {
        v->envFilterIndex = imin(filter, env_last_node(v->activeFilterEnv, true));
        v->envFilterTimeSec = 0.0;
        v->envFilterValue = v->envFilterWas = NODE(v->activeFilterEnv, v->envFilterIndex).value / 255.0;
    }
}

/* IT-style auto-vibrato: a 4096-TET pitch delta for this tick. */
int te_advance_auto_vibrato(TaudEngine *e, TaudVoice *v)
{
    int depth0 = v->activeVibratoDepth;
    int ftSweep, itRate, rampDepth, wave, pos, rawSample, pitchDelta;
    int64_t t;
    /* A controller's vibrato (control.c) rides the instrument's own LFO, and
     * its depth past any sweep; an instrument with none turns at the route's
     * rate. */
    if (depth0 == 0 || v->activeVibratoSpeed == 0) {
        double steps = v->ctlVibratoHz * AUTOVIB_PHASE_STEPS * 2.5 / TE_TICK_BPM(e);
        if (!v->ctlOn || v->ctlVibrato == 0.0) return 0;
        v->autoVibPhase = (v->autoVibPhase + (int)js_round(steps)) & (AUTOVIB_PHASE_STEPS - 1);
        rawSample = te_lfo_sample(e, asr32(v->autoVibPhase, 2), v->activeVibratoWaveform, &v->autoVibSmooth);
        return (int)js_round(rawSample * v->ctlVibrato / 127.0);
    }

    ftSweep = v->activeVibratoSweep;
    itRate = v->activeVibratoRate;
    /* The ramp and the phase move on, then are read, from the note's first
     * tick: Impulse Tracker's order (UpdateVibrato) and FastTracker 2's. */
    t = ++v->autoVibTicksSinceTrigger;
    v->autoVibPhase = (v->autoVibPhase + v->activeVibratoSpeed) & (AUTOVIB_PHASE_STEPS - 1);
    if (ftSweep != 0) {
        int64_t q = ((int64_t)depth0 * t) / ftSweep;
        rampDepth = q < depth0 ? (int)q : depth0;
    } else if (itRate != 0) {
        uint32_t q = (uint32_t)(t * itRate) >> 8;
        rampDepth = q < (uint32_t)depth0 ? (int)q : depth0;
    } else {
        rampDepth = depth0;
    }
    wave = v->activeVibratoWaveform;
    pos = asr32(v->autoVibPhase, 2);
    rawSample = te_lfo_sample(e, pos, wave, &v->autoVibSmooth);   /* LFO_WAVE_*, + LFO_WAVE_HALF */
    pitchDelta = asr32(rawSample * rampDepth * AUTOVIB_DEPTH_MUL, AUTOVIB_DEPTH_SHIFT);
    if (v->ctlOn && v->ctlVibrato != 0.0) pitchDelta += (int)js_round(rawSample * v->ctlVibrato / 127.0);
    return pitchDelta;
}

/* The walk on its own (wasm_parts.c). */
double te_advance_pf_role(const TaudEnvPoint *env, int loopWord, int susWord, bool keyOff,
                          double tickSec, int *idxBox, double *timeBox)
{
    return advance_pf_role(env, loopWord, susWord, keyOff, tickSec, idxBox, timeBox);
}
