/* Per-tick voice processing — port of tick.js.
 *
 * A mid-tick note-delay trigger (S $Dx) may swap the voice's instrument, so
 * nothing below caches one across it: every use indexes voice->instrumentId
 * afresh. */

#include "taud_internal.h"
#include <string.h>

#define FUNK_JITTER_DIVISOR 16
#define EXT_FUNK_MODE 3

static int funk_hop(int funkMode, int loopLen) { return imax(1, loopLen >> (funkMode & 3)); }

static int funk_grid_top(int hop, int loopStart, int loopLen, int sampleLen)
{
    return (int)floor((double)(sampleLen - loopLen - loopStart) / hop);
}

static int funk_grid_index(int pos, int hop, int loopStart, int K)
{
    if (pos < 0) return 0;
    return iclamp((int)js_round((double)(pos - loopStart) / hop), 0, K);
}

static int uniform_int(TaudEngine *e, int n)
{
    return imin((int)floor(te_random(e) * n), n - 1);
}

int te_funk_walk_step(int funkMode, int walk, int loopStart, int loopLen, int sampleLen)
{
    int hop = funk_hop(funkMode, loopLen);
    int K = funk_grid_top(hop, loopStart, loopLen, sampleLen);
    int n, next;
    if (K <= 0) return loopStart;
    n = funk_grid_index(walk, hop, loopStart, K);
    next = (funkMode >> 2) == 1 ? (n - 1 < 0 ? K : n - 1) : (n + 1 > K ? 0 : n + 1);
    return loopStart + next * hop;
}

int te_funk_walk_pointer(TaudEngine *e, int funkMode, int walk, int loopStart, int loopLen, int sampleLen)
{
    int family = funkMode >> 2, hop, K, n, reach, thrown;
    if (family < 2) return walk;
    hop = funk_hop(funkMode, loopLen);
    K = funk_grid_top(hop, loopStart, loopLen, sampleLen);
    if (K <= 0) return loopStart;
    if (family == 3) return loopStart + uniform_int(e, K + 1) * hop;
    n = funk_grid_index(walk, hop, loopStart, K);
    reach = imax(1, (int)js_round((double)(K + 1) / FUNK_JITTER_DIVISOR));
    thrown = n + uniform_int(e, 2 * reach + 1) - reach;
    return loopStart + iclamp(thrown, 0, K) * hop;
}

static void arm_mod_xfade(TaudEngine *e, int instId)
{
    int i;
    for (i = 0; i < TOTAL_VOICES; i++) {
        TaudVoice *v = &e->voices[i];
        if (v->active && v->instrumentId == instId) v->modXfade = MOD_XFADE_SAMPLES;
    }
    for (i = 0; i < e->bgCount; i++) {
        TaudVoice *bg = e->bg[i];
        if (bg->active && bg->instrumentId == instId) bg->modXfade = MOD_XFADE_SAMPLES;
    }
}

/* One quarter tick of every sounding PSG pair's auto-advance — a lane's, a
 * ghost's, an FM operator's (§5.5.4). Quarter 0 is the tick pass's; 1…3 are
 * the mixer's, at the frames a quarter of the tick apart. */
void te_psg_quarter_pass(TaudEngine *e)
{
    int i;
    for (i = 0; i < TOTAL_VOICES; i++) {
        TaudVoice *v = &e->voices[i];
        if (v->psg != NULL && v->active) te_psg_quarter_tick(v->psg);
    }
    for (i = 0; i < e->bgCount; i++) {
        TaudVoice *v = e->bg[i];
        if (v->psg != NULL && v->active) te_psg_quarter_tick(v->psg);
    }
}

/* Whether any voice is sounding a PSG pair: the mixer runs quarters only then. */
bool te_psg_live(const TaudEngine *e)
{
    int i;
    if (!e->hasPsg) return false;
    for (i = 0; i < TOTAL_VOICES; i++) if (e->voices[i].psg != NULL && e->voices[i].active) return true;
    for (i = 0; i < e->bgCount; i++) if (e->bg[i]->psg != NULL && e->bg[i]->active) return true;
    return false;
}

/* A voice out of sample sounds again, from silence if it had gone quiet, at
 * the lane's level and pitch as a struck note does. */
void te_wake_voice(TaudEngine *e, TaudVoice *v)
{
    if (!v->ranOut) return;
    if (!v->active) {
        v->active = true;
        v->attackRampSamples = inst_is_chip(&e->instruments[v->instrumentId]) ? 0 : e->attackRampSamples;
        v->snapMixVolume = true;
        v->snapPlaybackRate = true;
        v->snapPan = true;
        /* …where its envelope and fade have got to meanwhile. */
        v->envVolMix = v->envVolume;
        v->envVolStep = 0.0;
        v->fadeoutMix = v->fadeoutVolume;
        v->fadeoutMixStep = 0.0;
    }
    v->ranOut = false;
    v->rampOutSamples = 0;
    v->rampOutGain = 0.0;
}

void te_restart_voice(TaudEngine *e, TaudVoice *v)
{
    if (v->takeInst != 0) te_take_waiting(e, v, -1.0);     /* Z $D111: a restart waits for no loop */
    te_wake_voice(e, v);
    v->samplePos = v->activeSamplePlayStart;
    v->forward = true;
    /* The SAMPLE starts over, and nothing else of the note: its envelopes, its
     * key-off, its fade and its auto-vibrato go on (Impulse Tracker's CommandQ
     * writes the sample's position alone, IT_M_EFF.INC :2560; FastTracker 2's
     * doMultiNoteRetrig calls triggerNote, never triggerInstrument). A voice
     * whose sound te_retrig_hand_off gave to a ghost is a fresh note. */
    if (v->retrigFresh) {
        v->keyOff = false;
        v->envIndex = 0; v->envTimeSec = 0.0;
        v->envPanIndex = 0; v->envPanTimeSec = 0.0;
        v->envPan = v->activePanEnv[0].value / 255.0;
        if (v->hasPitchEnv) {
            v->envPitchValue = te_seed_pf_role(v->activePitchEnv, v->activePitchEnvLoop,
                v->activePitchEnvSustain, &v->envPitchIndex, &v->envPitchTimeSec);
        } else {
            v->envPitchValue = PITCH_ENV_REST; v->envPitchIndex = 0; v->envPitchTimeSec = 0.0;
        }
        if (v->hasFilterEnv) {
            v->envFilterValue = te_seed_pf_role(v->activeFilterEnv, v->activeFilterEnvLoop,
                v->activeFilterEnvSustain, &v->envFilterIndex, &v->envFilterTimeSec);
        } else {
            v->envFilterValue = 0.5; v->envFilterIndex = 0; v->envFilterTimeSec = 0.0;
        }
        v->fadeoutVolume = 1.0;
        v->fadeoutMix = 1.0;
        v->fadeoutMixStep = 0.0;
        v->autoVibPhase = 0;
        v->autoVibTicksSinceTrigger = 0;
        memset(&v->autoVibSmooth, 0, sizeof v->autoVibSmooth);
    }
    te_loops_start(v);
    v->filterY1 = 0.0; v->filterY2 = 0.0; v->filterX1 = 0.0; v->filterX2 = 0.0;
    v->right.filterY1 = 0.0; v->right.filterY2 = 0.0;
    v->right.filterX1 = 0.0; v->right.filterX2 = 0.0;
    if (v->harm != NULL) v->harm->epoch = 0;
    if (v->harmOuter != NULL) v->harmOuter->epoch = 0;
    v->right.bitcrusherCounter = 0;
    v->right.bitcrusherHeld = 0.0;
    v->right.nesDpcmCounter = 63;
    /* An OPL channel restarts the way the chip re-keys one: the attack from
     * wherever each envelope stands, the phase from zero (§5.5.2). */
    /* Unless te_retrig_hand_off gave its sound to a ghost, which took those
     * envelopes along: then it keys on from silence, as for a fresh note. */
    bool carry = !v->retrigFresh;
    v->retrigFresh = false;
    if (v->opl != NULL && v->opl->patch != NULL) te_opl_key_on(v->opl, v->opl->patch, carry);
    /* …and a PSG pair the same way; an oscillator with its X flag set
     * restarts its internal status here too, as at any key-on (§5.5.4). */
    if (v->psg != NULL && v->psg->patch != NULL) te_psg_key_on(v->psg, v->psg->patch, carry);
    /* A voice sounding a formant instrument says its syllable again (item 212). */
    if (v->formant != NULL) te_formant_restart(e, v->formant);
}

static void advance_sample_mod(TaudEngine *e, TaudVoice *voice)
{
    TaudInst *inst;
    int sampleLen, step;
    const TaudModGeom *g;
    if (voice->modPeriod == 0 || !voice->active || voice->modExtended) return;
    inst = &e->instruments[voice->instrumentId];
    if (inst->modOp == MOD_OFF) return;
    sampleLen = imax(voice->activeSampleLength, 1);
    g = te_resolve_mod_geom(&voice->modGeom, inst, voice->activeSampleLoopStart, voice->activeSampleLoopEnd, sampleLen);
    if (!g->live) return;
    if (++voice->modTickCount < voice->modPeriod) return;
    voice->modTickCount = 0;
    step = MOD_STEP[inst->modOp];
    if (inst->modOp == MOD_INVERT) {
        int n;
        for (n = 0; n < MOD_WALK_SCAN; n++) {
            int i;
            voice->modWritePos = (voice->modWritePos + 1) % imax(g->dl, 1);
            i = g->ds + voice->modWritePos;
            if (te_mod_touches(g, inst->modInvert, i)) { te_inst_toggle_mod_bit(inst, i, sampleLen); break; }
        }
        return;
    }
    te_inst_snapshot_mod_state(inst);
    if (te_is_rol_op(inst->modOp)) {
        inst->modRot = (inst->modRot + step) % g->dl;
        inst->modOn = inst->modRot != 0;
    } else if (te_is_jump_op(inst->modOp)) {
        inst->modRot = te_jump_rot(e, inst->modOp, g->dl);
        inst->modOn = inst->modRot != 0;
    } else if (te_is_rnd_op(inst->modOp)) {
        inst->modScatter = te_scatter_reach(inst->modOp, g->dl);
        inst->modSeed = te_scatter_seed(e);
        inst->modOn = inst->modScatter > 0;
    } else {
        inst->modSub = (inst->modSub + step) & 0xff;
        inst->modOn = inst->modSub != 0;
    }
    arm_mod_xfade(e, voice->instrumentId);
}

static void step_extended_mod_once(TaudEngine *e, TaudVoice *voice, TaudInst *inst, const TaudModGeom *g, int sampleLen)
{
    TaudExtOp op;
    int dl;
    inst->modStepIndex++;
    op = te_decode_ext_op(inst->modOpExt);
    dl = imax(g->dl, 1);
    switch (op.kind) {
    case EXT_KIND_NOOP:
        break;
    case EXT_KIND_INVERT: {
        int n;
        for (n = 0; n < MOD_WALK_SCAN; n++) {
            int i;
            voice->modWritePos = (voice->modWritePos + 1) % dl;
            i = g->ds + voice->modWritePos;
            if (te_ext_mod_touches(g, inst->modInvert, inst->modF, inst->modStepIndex, i)) {
                te_inst_toggle_mod_bit(inst, i, sampleLen);
                break;
            }
        }
        break;
    }
    case EXT_KIND_INVERT_JIT: {
        int reach = imax(1, (int)js_round(te_ext_jitter_frac((int)op.param) * dl));
        int n;
        for (n = 0; n < MOD_WALK_SCAN; n++) {
            int jitter = (int)floor(te_random(e) * (2 * reach + 1)) - reach;
            int i;
            voice->modWritePos = (((voice->modWritePos + 1 + jitter) % dl) + dl) % dl;
            i = g->ds + voice->modWritePos;
            if (te_ext_mod_touches(g, inst->modInvert, inst->modF, inst->modStepIndex, i)) {
                te_inst_toggle_mod_bit(inst, i, sampleLen);
                break;
            }
        }
        break;
    }
    case EXT_KIND_FUNK:
    case EXT_KIND_FUNK_JIT: {
        int pos;
        inst->modFunkLen = dl;
        inst->modFunkWalk = te_funk_walk_step(EXT_FUNK_MODE, inst->modFunkWalk, g->ds, dl, sampleLen);
        pos = inst->modFunkWalk;
        if (op.kind == EXT_KIND_FUNK_JIT) {
            int hop = funk_hop(EXT_FUNK_MODE, dl);
            int K = funk_grid_top(hop, g->ds, dl, sampleLen);
            if (K > 0) {
                int reach = imax(1, (int)js_round(te_ext_jitter_frac((int)op.param) * (K + 1)));
                int n = funk_grid_index(inst->modFunkWalk, hop, g->ds, K);
                int thrown = n + uniform_int(e, 2 * reach + 1) - reach;
                pos = g->ds + iclamp(thrown, 0, K) * hop;
            }
        }
        inst->modFunkPos = pos;
        break;
    }
    case EXT_KIND_MIRROR:
        inst->modExtMirror = !inst->modExtMirror;
        inst->modOn = inst->modExtMirror;
        break;
    case EXT_KIND_SWAP:
        if (dl >= 2) {
            int a = g->ds + (int)floor(te_random(e) * dl);
            int b2 = g->ds + (int)floor(te_random(e) * dl);
            if (b2 == a) b2 = g->ds + ((a - g->ds + 1) % dl);
            inst->modExtSwapA = a;
            inst->modExtSwapB = b2;
            inst->modOn = true;
        }
        break;
    case EXT_KIND_ROL:
        te_inst_snapshot_mod_state(inst);
        inst->modRot = ((inst->modRot + (int)op.param) % dl + dl) % dl;
        inst->modOn = inst->modRot != 0;
        arm_mod_xfade(e, voice->instrumentId);
        break;
    case EXT_KIND_JUMP_N: {
        int param = (int)op.param;
        int slice = imax(1, (int)js_round((double)dl / param));
        int idx = imin((int)floor(te_random(e) * param), param - 1);
        te_inst_snapshot_mod_state(inst);
        inst->modRot = (idx * slice) % dl;
        inst->modOn = true;
        arm_mod_xfade(e, voice->instrumentId);
        break;
    }
    case EXT_KIND_JUMP_N_BOUNDED: {
        int reach, thrown;
        te_inst_snapshot_mod_state(inst);
        reach = imax(1, (int)js_round((double)dl / op.param));
        thrown = (int)floor(te_random(e) * (2 * reach + 1)) - reach;
        inst->modRot = ((thrown % dl) + dl) % dl;
        inst->modOn = true;
        arm_mod_xfade(e, voice->instrumentId);
        break;
    }
    case EXT_KIND_SCATTER:
        te_inst_snapshot_mod_state(inst);
        inst->modScatter = imax(1, imin((int)js_round(dl * op.param), dl));
        inst->modSeed = te_scatter_seed(e);
        inst->modOn = inst->modScatter > 0;
        arm_mod_xfade(e, voice->instrumentId);
        break;
    case EXT_KIND_SUB:
        te_inst_snapshot_mod_state(inst);
        inst->modSub = (inst->modSub + (int)op.param) & 0xff;
        inst->modOn = inst->modSub != 0;
        arm_mod_xfade(e, voice->instrumentId);
        break;
    case EXT_KIND_XOR:
        te_inst_snapshot_mod_state(inst);
        inst->modXor = (inst->modXor ^ (int)op.param) & 0xff;
        inst->modOn = inst->modXor != 0;
        arm_mod_xfade(e, voice->instrumentId);
        break;
    case EXT_KIND_BITROT:
        inst->modBitRot = (((inst->modBitRot + (int)op.param) % 8) + 8) % 8;
        inst->modOn = inst->modBitRot != 0;
        break;
    case EXT_KIND_BITPERM:
        inst->modBitPermIdx = (int)op.param;
        inst->modBitPermOn = !inst->modBitPermOn;
        inst->modOn = inst->modBitPermOn;
        break;
    default:
        break;
    }
}

/* Argument-extension clock: stepped per SAMPLE from the mixer. */
void te_advance_sample_mod_extended(TaudEngine *e, TaudVoice *voice, double spt)
{
    TaudInst *inst;
    int sampleLen;
    const TaudModGeom *g;
    double periodSamples;
    if (!voice->modExtended || !voice->active) return;
    inst = &e->instruments[voice->instrumentId];
    if (inst->modOpExt == 0 || voice->modStepTicks <= 0) return;
    sampleLen = imax(voice->activeSampleLength, 1);
    g = te_resolve_mod_geom(&voice->modGeom, inst, voice->activeSampleLoopStart, voice->activeSampleLoopEnd, sampleLen);
    if (!g->live) return;
    voice->modSamplesIntoStep += 1.0;
    periodSamples = voice->modStepTicks * spt;
    if (periodSamples <= 0 || voice->modSamplesIntoStep < periodSamples) return;
    voice->modSamplesIntoStep -= periodSamples;
    step_extended_mod_once(e, voice, inst, g, sampleLen);
}

static void fire_note_action(TaudEngine *e, TaudVoice *voice, int vi)
{
    int i;
    switch (voice->delayedAction) {
    case 0:
        te_key_off(e, voice, false);
        break;
    case 1:
        te_release_fire(e, voice);
        te_start_cut_ramp(e, voice);
        te_cut_layer_children(e, vi);
        break;
    case 2:
        break;
    case 3:
        te_release_fire(e, voice);
        voice->noteFading = true;
        break;
    case 4:
        te_key_off(e, voice, true);
        for (i = 0; i < e->bgCount; i++) {
            TaudVoice *bg = e->bg[i];
            if (te_is_sounding_child(e, bg, vi)) te_key_off(e, bg, true);
        }
        break;
    default:
        break;
    }
}

static void update_filter_cutoff(TaudVoice *v)
{
    if (v->hasFilterEnv) {
        if (v->filterSfMode) {
            int baseCut = v->activeDefaultCutoff < 0xffff ? v->activeDefaultCutoff : 13500;
            v->currentCutoff = (int)dclamp(trunc(baseCut * v->envFilterValue), 0, 0xffff);
        } else {
            int baseCut = v->activeDefaultCutoff < 255 ? v->activeDefaultCutoff : 254;
            v->currentCutoff = (int)dclamp(trunc(baseCut * v->envFilterValue), 0, 254);
        }
    }
}

/* What the pitch envelope adds to the note: node $80 nothing, and a step an
 * eighth of a semitone (TAUD_ENGINE_SPEC.md §7.4). */
static int pitch_env_delta(const TaudVoice *v)
{
    return v->hasPitchEnv
        ? (int)js_round(((v->envPitchValue - PITCH_ENV_REST) * 255.0 * 4096.0) / 96.0)
        : 0;
}

/* What a row scheduled for a later tick of itself: the note cut (S $Cx), the
 * delayed note event (S $Dx) and the S $Dxny follow-up action. They fire at
 * the boundary that STARTS their tick, as a row's own events fire at the
 * boundary that starts the row (TAUD_ENGINE_SPEC.md §2.2, §6.3), and before
 * that tick's effects (te_apply_tick_effects), whenever the row goes on. */
void te_apply_tick_events(TaudEngine *e)
{
    int vi;
    for (vi = 0; vi < TOTAL_VOICES; vi++) {
        TaudVoice *voice = &e->voices[vi];
        if (voice->cutAtTick != e->tickInRow && voice->noteDelayTick != e->tickInRow &&
            voice->keyOffTick != e->tickInRow && voice->noteActionTick != e->tickInRow) continue;

        if (voice->cutAtTick == e->tickInRow) {
            te_release_fire(e, voice);
            voice->noteVolume = 0;
            voice->rowVolume = 0;
            voice->noteWasCut = true;
        }

        if (voice->noteDelayTick == e->tickInRow) te_begin_delayed_cell(e, vi);
        if (voice->keyOffTick == e->tickInRow) {
            voice->keyOffTick = -1;
            te_key_off(e, voice, false);
        }

        if (voice->noteActionTick == e->tickInRow) {
            fire_note_action(e, voice, vi);
            voice->noteActionTick = -1;
        }
    }
}

/* One tick's worth of the host's tempo glide (te_set_tempo_scale). */
static void tempo_glide_step(TaudEngine *e, double tickSec)
{
    double t;
    if (e->tempoGlideSec <= 0.0) return;
    e->tempoGlideAt += tickSec;
    t = e->tempoGlideAt / e->tempoGlideSec;
    if (t >= 1.0) {
        e->tempoScale = e->tempoTo;
        e->tempoGlideSec = 0.0;
    } else {
        e->tempoScale = e->tempoFrom * js_exp(js_log(e->tempoTo / e->tempoFrom) * t);
    }
}

/* A step of the voice's pitch slide (E, F coarse) and tone portamento (G,
 * L), on a tick they run: its note moves; *slid says it moved, *portaJump that
 * it is a portamento changing the note, not bending it (§8.8). The lane's own
 * voices and the release voices following a lane (release.c) alike. */
static void pitch_motion_tick(TaudEngine *e, TaudVoice *voice, bool *slidOut, bool *portaJumpOut)
{
    bool slid, portaJump;
    /* Pitch slides (E/F coarse). */
    slid = false;
    portaJump = false;
    if (voice->slideMode == 1 || voice->slideMode == 2) {
        double nv;
        slid = true;
        if (e->toneMode == 1) nv = te_amiga_slide_tick(voice, voice->slideArg);
        else if (e->toneMode == 2) nv = te_linear_freq_slide_tick(voice, voice->slideArg);
        else nv = voice->noteVal + voice->slideArg;
        voice->noteVal = dclamp(nv, 0x20, 0xffff);
        voice->basePitch = voice->noteVal;
    }

    /* Tone portamento (G). */
    if (voice->tonePortaTarget >= 0 && voice->tonePortaSpeed > 0) {      /* (Z $D000 pauses it) */
        double target = voice->tonePortaTarget;
        int sp = voice->tonePortaSpeed;
        bool underway = voice->portaUnderway, arrived;
        double left;                                /* still to go after this step, in sp's unit */
        if (e->toneMode == 2) {
            double targetFreq, dir;
            if (voice->linearFreq < 0.0) voice->linearFreq = te_note_val_to_freq_hz(voice->noteVal);
            targetFreq = te_note_val_to_freq_hz(target);
            dir = targetFreq > voice->linearFreq ? 1.0 : -1.0;
            voice->linearFreq += dir * sp;
            left = (targetFreq - voice->linearFreq) * dir;
            if ((dir > 0 && voice->linearFreq >= targetFreq) || (dir < 0 && voice->linearFreq <= targetFreq)) {
                voice->linearFreq = targetFreq;
                voice->noteVal = target;
                voice->tonePortaTarget = -1;
            } else {
                voice->noteVal = dclamp(te_freq_hz_to_note_val(voice->linearFreq), 0x20, 0xffff);
            }
            voice->basePitch = voice->noteVal;
            voice->amigaPeriod = -1.0;
        } else {
            int delta = target > voice->noteVal ? sp : -sp;
            voice->noteVal += delta;
            left = fabs(target - voice->noteVal);
            if ((delta > 0 && voice->noteVal >= target) || (delta < 0 && voice->noteVal <= target)) {
                voice->noteVal = target;
                voice->tonePortaTarget = -1;
            }
            voice->basePitch = voice->noteVal;
            voice->amigaPeriod = -1.0;
            voice->linearFreq = -1.0;
        }
        /* A portamento that arrives in the step it began with is a note
         * change (the legato chain of G $FFFF), not a bend; and so is one
         * whose first step leaves no more than half its own size to go: a
         * tracker's quick glide, a leap and then what was left (§8.8). */
        slid = true;
        arrived = voice->tonePortaTarget < 0;
        portaJump = underway ? arrived && voice->portaQuick : arrived || 2.0 * left <= sp;
        voice->portaUnderway = !arrived;
        voice->portaQuick = portaJump;
    } else {
        voice->portaUnderway = false;
        voice->portaQuick = false;
    }

    *slidOut = slid;
    *portaJumpOut = portaJump;
}

/* A layer child's or an operator's tick: it takes its parent's pitch, level
 * and place, and is let go with it. Without a parent it becomes a ghost, and
 * an operator nothing: false = drop it. */
static bool follow_parent(TaudEngine *e, TaudVoice *bg)
{
    TaudVoice *parent = bg->fmOperator
        ? bg->fmParent
        : (bg->sourceChannel >= 0 && bg->sourceChannel < TOTAL_VOICES ? &e->voices[bg->sourceChannel] : NULL);
    if (bg->fmOperator && (parent == NULL || !(parent->active || parent->ranOut) ||
        parent->fmRig == NULL || parent->fmRig->voices[0] != parent)) {
        bg->active = false;
        bg->fmOperator = false;
        bg->fmParent = NULL;
        return false;
    }
    if (parent == NULL || !(parent->active || bg->fmOperator)) {
        if (parent != NULL && !bg->keyOff && !bg->noteFading) {
            if (parent->keyOff) {
                te_key_off_now(e, bg, false);
            } else if (parent->noteFading) {
                bg->noteFading = true;
            }
        }
        bg->isLayerChild = false;
        bg->pitchGlide = PITCH_GLIDE_MOVE;
        bg->layerPitchMod = 0;
        bg->layerFixedNote = -1;
        return true;
    }
    if (bg->layerFixedNote >= 0) {
        bg->noteVal = bg->layerFixedNote; /* its excess is the trigger's */
    } else {
        /* The parent's pitch, whole, plus this entry's place against it;
         * what a note value cannot hold goes into the excess, as at the
         * trigger. */
        double full = parent->noteVal + parent->pitchExcess + bg->layerRelDetune;
        bg->noteVal = dclamp(full, 0x20, 0xffff);
        bg->pitchExcess = full - bg->noteVal;
    }
    bg->layerPitchMod = parent->pitchModDelta;
    bg->pitchGlide = parent->pitchGlide;
    bg->basePitch = bg->noteVal;
    bg->amigaPeriod = -1.0;
    bg->linearFreq = -1.0;
    if (parent->keyOff && !bg->keyOff) te_key_off_now(e, bg, false);
    if (parent->noteFading && !bg->noteFading) bg->noteFading = true;
    bg->channelVolume = parent->channelVolume;
    bg->channelVolumeSet = parent->channelVolumeSet;
    bg->channelPanSet = parent->channelPanSet;
    bg->noteVolume = parent->noteVolume;
    bg->rowVolume = parent->rowVolume;
    if (bg->fxSerial != 0) {        /* an articulation's note: its part of the key's volume */
        bg->noteVolume = iclamp((int)js_round(parent->noteVolume * bg->fxVol), 0, e->volMax);
        bg->rowVolume = iclamp((int)js_round(parent->rowVolume * bg->fxVol), 0, e->volMax);
    }
    /* The lane's pan and elevation, the note's, plus the child's own offset
     * from the parent's layer. */
    bg->channelPan = parent->channelPan;
    bg->rowPan = parent->rowPan;
    bg->panbrelloOffset = parent->panbrelloOffset;
    bg->panAzimuth = parent->panAzimuth;
    bg->panElevation = parent->panElevation;
    bg->notePan = te_bound_note_pan(e, parent->notePan + bg->layerRelPan);
    bg->noteElevation = parent->noteElevation + bg->layerRelElevation;
    return true;
}

/* Q on lane vi: the note is struck again where it stands, a metainstrument's
 * whole (spec §6 "The effects", step 13). What ran out of sample comes back
 * with it — the lane's own voice, and the layers and operators the pool kept
 * for it. That is ProTracker's and FastTracker 2's, and ONE OF THE TWO DELIBERATE
 * EXCEPTIONS to following Impulse Tracker (spec §6), whose Q strikes nothing on a channel
 * its sample's end has turned off: a converter can leave a strike out
 * (it2taud does), but cannot write a roll into one cell. */
static void retrigger_note(TaudEngine *e, TaudVoice *voice, int vi)
{
    int i;
    /* Byte 186 bit 6: ghost the outgoing sound per its NNA first. */
    te_retrig_hand_off(e, voice, vi);
    te_restart_voice(e, voice);
    for (i = 0; i < e->bgCount; i++) {
        TaudVoice *bg = e->bg[i];
        if (te_is_note_part(e, bg, vi)) bg->isLayerChild = true;
        if (te_is_sounding_child(e, bg, vi)) te_restart_voice(e, bg);
    }
    voice->noteVolume = te_apply_retrig_vol_mod(voice->noteVolume, voice->retrigVolMod, e->volStep, e->volMax);
    voice->rowVolume = voice->noteVolume;
    /* Struck again at that volume, every part of the note. */
    voice->struckVol = te_zone_vol(e, voice->noteVolume);
    for (i = 0; i < e->bgCount; i++) {
        TaudVoice *bg = e->bg[i];
        int vol = bg->fxSerial != 0 ? iclamp((int)js_round(voice->noteVolume * bg->fxVol), 0, e->volMax) : voice->noteVolume;
        if (te_is_sounding_child(e, bg, vi)) bg->struckVol = te_zone_vol(e, vol);
    }
}

/* Q's countdown on lane vi, Impulse Tracker's (IT_M_EFF.INC InitCommandQ,
 * CommandQ): a note on the row, or a delayed one struck on this tick, loads
 * it; any other tick of a Q row counts it down and strikes at 0. It stands
 * still on rows without a Q and no note resets it. */
static void retrigger_tick(TaudEngine *e, TaudVoice *voice, int vi)
{
    if (voice->retrigActive && !voice->noteWasCut) {
        if (voice->retrigLoad) {
            voice->retrigCounter = voice->retrigInterval;
        } else if (--voice->retrigCounter <= 0) {
            voice->retrigCounter = voice->retrigInterval;
            if (voice->active || voice->ranOut) retrigger_note(e, voice, vi);
        }
    }
    voice->retrigLoad = false;
}

/* A fine slide's step still to be heard (§8.8): this tick's share of it, so
 * the row's last tick lands on the note. True when there was any. */
static bool fine_slide_share(TaudEngine *e, TaudVoice *v, bool stepped)
{
    int left = e->tickRate + e->finePatternDelayExtra - e->tickInRow;
    if (v->fineSlideLag == 0.0) return false;
    if (left <= 1 || stepped) v->fineSlideLag = 0.0;
    else v->fineSlideLag -= v->fineSlideLag / left;
    return true;
}

/* The voice's pitch and filter for the tick now starting: its note with what
 * the effects laid over it, the auto-vibrato, the pitch envelope and the
 * lane's controllers. */
static void compose_voice(TaudEngine *e, TaudVoice *v, double pitch)
{
    double finalPitch;
    te_mod_update(e, v);
    finalPitch = dclamp(pitch + te_advance_auto_vibrato(e, v) + pitch_env_delta(v) + v->ctlPitch, 0x20, 0xffff);
    v->playbackRate = te_compute_playback_rate(e, v, finalPitch, e->tuningRatio);
    if (v->snapPlaybackRate) v->currentPlaybackRate = v->playbackRate;  /* its first frame moves by it too */
    v->renderPitch = finalPitch;
    update_filter_cutoff(v);
    te_refresh_voice_filter(e, v);
}

/* Whether a tick counts for the invert loop (S $F0xx) and for the funk repeat
 * (Z $Ffxx), ProTracker's EFx of 1.1B and of 1.0: every tick but a row's first,
 * and that one on the row of the command and on a pattern delay's repeats. So
 * the TRACKERS play it: 1.0C (unpacked, $C182), 1.1A ($F324), 1.1B ($F4EC) and
 * Detron's 2.3D ($14832) call it from the later ticks' routine alone ($B9EA,
 * $EACA, $EC86, $1405E), before the tick's effects, and EFx runs into it. The
 * published playroutines, and the one 2.3D saves with an executable module
 * ($1795A), run it on the first tick as well. */
static bool efx_tick_counts(const TaudEngine *e, bool onRow)
{
    return e->tickInRow != 0 || e->patternDelayActive || onRow;
}

/* Invert loop (S $F0xx). */
static void invert_loop_tick(TaudEngine *e)
{
    int vi;
    for (vi = 0; vi < TOTAL_VOICES; vi++) {
        TaudVoice *voice = &e->voices[vi];
        TaudInst *inst;
        if (voice->invertSpeed == 0 || !voice->active) continue;
        if (!efx_tick_counts(e, voice->invertOnRow)) continue;
        inst = &e->instruments[voice->instrumentId];
        if (voice->activeSampleLoopEnd <= voice->activeSampleLoopStart) continue;
        voice->invertAccumulator += voice->invertSpeed;
        if (voice->invertAccumulator >= 0x80) {
            int loopLen = imax(voice->activeSampleLoopEnd - voice->activeSampleLoopStart, 1);
            voice->invertAccumulator = 0;
            voice->invertWritePos = (voice->invertWritePos + 1) % loopLen;
            te_inst_toggle_invert_bit(inst, voice->invertWritePos, loopLen);
        }
    }
}

/* Funk repeat (Z $Ffxx): the pointer the loop's next restart takes. */
static void funk_repeat_tick(TaudEngine *e)
{
    int vi;
    for (vi = 0; vi < TOTAL_VOICES; vi++) {
        TaudVoice *voice = &e->voices[vi];
        int mode, loopStart, loopLen, sampleLen;
        if (voice->funkSpeed == 0 || !voice->active) continue;
        if (!efx_tick_counts(e, voice->funkOnRow)) continue;
        mode = voice->activeLoopMode & 3;
        if (mode != 1 && mode != 2) continue;
        loopStart = voice->activeSampleLoopStart;
        loopLen = voice->activeSampleLoopEnd - loopStart;
        sampleLen = voice->activeSampleLength;
        if (loopLen <= 0 || loopStart + loopLen > sampleLen) continue;
        voice->funkAccumulator = (voice->funkAccumulator + voice->funkSpeed) & 0xff;
        if ((voice->funkAccumulator & 0x80) != 0) {
            voice->funkAccumulator = 0;
            voice->funkWalk = te_funk_walk_step(voice->funkMode, voice->funkWalk, loopStart, loopLen, sampleLen);
            voice->funkPos = te_funk_walk_pointer(e, voice->funkMode, voice->funkWalk, loopStart, loopLen, sampleLen);
        }
    }
}

/* The effects of the tick now STARTING (TAUD_ENGINE_SPEC.md §6 "The effects"), run at the
 * boundary that starts it, after the row's events or the ones scheduled for
 * it — where every classic tracker runs them. Which of them act on a row's
 * first tick is Impulse Tracker's rule: the slides rest, the oscillators, the
 * tremor and the retrigger do not. Until 6.0.0 they ran at the END of a tick,
 * one too late. */
void te_apply_tick_effects(TaudEngine *e)
{
    int vi, i;

    te_fx_tick(e);
    invert_loop_tick(e);
    funk_repeat_tick(e);

    for (vi = 0; vi < TOTAL_VOICES; vi++) {
        TaudVoice *voice = &e->voices[vi];
        double pitchToMixer;
        bool slid = false, portaJump = false, lagged, stepped;
        /* A slide moves nothing on a row's first tick, nor on the tick a
         * delayed note is struck: that is the note's first. */
        bool sliding = e->tickInRow > voice->cellTick;
        bool restarted = !voice->active;

        if (restarted) {
            retrigger_tick(e, voice, vi);
            if (!voice->active) continue;
        }

        if (sliding) pitch_motion_tick(e, voice, &slid, &portaJump);

        if (sliding) {
            /* Volume slides (D coarse). */
            if (voice->volSlide != 0) {
                voice->noteVolume = iclamp(voice->noteVolume + voice->volSlide * e->volStep, 0, e->volMax);
                voice->rowVolume = voice->noteVolume;
            }
            if (voice->volColSlideUp != 0) {
                voice->noteVolume = imin(voice->noteVolume + voice->volColSlideUp, e->volMax);
                voice->rowVolume = voice->noteVolume;
            }
            if (voice->volColSlideDown != 0) {
                voice->noteVolume = imax(voice->noteVolume - voice->volColSlideDown, 0);
                voice->rowVolume = voice->noteVolume;
            }
            if (voice->nSlideDir != 0) {
                voice->channelVolume = iclamp(voice->channelVolume + voice->nSlideDir * e->volStep, 0, e->volMax);
            }
            if (voice->panColSlideRight != 0) te_apply_note_pan_slide(e, voice, voice->panColSlideRight);
            if (voice->panColSlideLeft != 0) te_apply_note_pan_slide(e, voice, -voice->panColSlideLeft);
            if (voice->chanPanSlideRight != 0) te_apply_pan_slide(e, voice, voice->chanPanSlideRight);
            if (voice->chanPanSlideLeft != 0) te_apply_pan_slide(e, voice, -voice->chanPanSlideLeft);
            if (voice->spatialSlideActive) {
                double step[2];
                te_step_toward_target(voice->panAzimuth, voice->panElevation,
                    voice->spatialTargetAz, voice->spatialTargetEl, voice->mem.z / 8.0, step);
                te_apply_pan_set(e, voice, step[0]);
                voice->panElevation = step[1];
            }
        }

        /* Tremor (I): the phase this tick is in, then one tick of it gone.
         * The gate is this tick's: an ON tick plays the note volume again. */
        if (voice->tremorOn != 0) {
            int limit = voice->tremorPhaseOn ? voice->tremorOnTime : voice->tremorOffTime;
            if (voice->tremorTickInPhase >= limit) {
                voice->tremorTickInPhase = 0;
                voice->tremorPhaseOn = !voice->tremorPhaseOn;
            }
            voice->tremorTickInPhase++;
            voice->rowVolume = voice->tremorPhaseOn ? voice->noteVolume : 0;
        }

        /* The oscillators (H/U, R, Y) step, then are read, on every tick. */
        pitchToMixer = voice->noteVal;
        if (voice->vibratoActive) {
            int sine, pitchDelta;
            voice->vibratoLfoPos = te_advance_lfo_phase(voice->vibratoLfoPos, voice->mem.huSpeed);
            sine = te_lfo_sample_wide(e, voice->vibratoLfoPos, voice->vibratoWave, &voice->vibratoSmooth);
            pitchDelta = asr32(sine * voice->mem.huDepth, voice->vibratoFineShift - (voice->vibratoWide ? 2 : 0));
            pitchToMixer = dclamp(voice->noteVal + pitchDelta, 0x20, 0xffff);
        }

        lagged = fine_slide_share(e, voice, voice->arpActive || voice->glissandoOn);
        if (lagged) pitchToMixer = dclamp(pitchToMixer + voice->fineSlideLag, 0x20, 0xffff);

        /* Glissando (S $1x). */
        if (voice->glissandoOn) {
            int semis = (int)trunc((pitchToMixer * 12 + 2048) / 4096);
            pitchToMixer = iclamp((semis * 4096) / 12, 0x20, 0xffff);
        }

        if (voice->tremoloActive) {
            int sine, volDelta;
            voice->tremoloLfoPos = te_advance_lfo_phase(voice->tremoloLfoPos, voice->mem.rSpeed);
            sine = te_lfo_sample_wide(e, voice->tremoloLfoPos, voice->tremoloWave, &voice->tremoloSmooth);
            volDelta = asr32(sine * voice->mem.rDepth, 9);
            voice->rowVolume = iclamp(voice->noteVolume + volDelta * e->volStep, 0, e->volMax);
        }

        if (voice->panbrelloActive) {
            int sine;
            if ((voice->panbrelloWave & 7) == LFO_WAVE_RANDOM) {
                /* The speed is how many ticks a value is held; the phase counts
                 * them down (IT_M_EFF.INC CommandY). */
                if (--voice->panbrelloLfoPos <= 0) {
                    voice->panbrelloLfoPos = voice->mem.ySpeed;
                    voice->panbrelloSmooth.last = te_lfo_sample_wide(e, 0, voice->panbrelloWave, &voice->panbrelloSmooth);
                }
                sine = voice->panbrelloSmooth.last;
            } else {
                voice->panbrelloLfoPos = te_advance_lfo_phase(voice->panbrelloLfoPos, voice->mem.ySpeed);
                sine = te_lfo_sample_wide(e, voice->panbrelloLfoPos, voice->panbrelloWave, &voice->panbrelloSmooth);
            }
            voice->panbrelloOffset = asr32(sine * voice->mem.yDepth, 7);
        }                   /* and holds, till a note or a pan command (spatial.c) */

        /* Arpeggio (J): a row's first tick is the note. */
        if (voice->arpActive) {
            int voiceIdx = (e->tickInRow - voice->cellTick) % 3;
            int arpDelta = voiceIdx == 1 ? voice->arpOff1 : voiceIdx == 2 ? voice->arpOff2 : 0;
            pitchToMixer = dclamp(voice->basePitch + arpDelta, 0x20, 0xffff);
            voice->lastArpVoice = voiceIdx;
        }

        if (!restarted) retrigger_tick(e, voice, vi);

        if (e->fx != NULL) {        /* what an articulation's controls make of the note */
            double gain = te_fx_gain(e, vi);
            pitchToMixer = dclamp(pitchToMixer + te_fx_pitch(e, vi), 0x20, 0xffff);
            if (gain != 1.0) {
                int base = voice->tremorOn != 0 || voice->tremoloActive ? voice->rowVolume : voice->noteVolume;
                voice->rowVolume = iclamp((int)js_round(base * gain), 0, e->volMax);
            }
        }

        voice->pitchModDelta = pitchToMixer - voice->noteVal;
        compose_voice(e, voice, pitchToMixer);
        /* A slide's step glides over the whole tick whatever its size, and a
         * change of note is over at once: a quick portamento's, and each of an
         * arpeggio's or a glissando's, the one back to the note included. */
        stepped = voice->arpActive || voice->glissandoOn;
        voice->pitchGlide = stepped || voice->pitchStepped ? PITCH_GLIDE_NOTE
                          : lagged || (slid && !portaJump) ? PITCH_GLIDE_SLIDE
                          : portaJump ? PITCH_GLIDE_NOTE : PITCH_GLIDE_MOVE;
        voice->pitchStepped = stepped;
    }

    if (e->tickInRow > 0) {
        /* Tempo slide (T $00xx) and global volume slide (W coarse), once per
         * tick at the playhead level. */
        for (vi = 0; vi < TOTAL_VOICES; vi++) {
            TaudVoice *voice = &e->voices[vi];
            if (e->tickInRow <= voice->cellTick) continue;     /* its cell's own first tick */
            if (voice->tempoSlideDir != 0) {
                int tempoByte = iclamp(e->bpm - 0x19 + voice->tempoSlideDir * voice->tempoSlideAmount, 0, 0xff);
                e->bpm = iclamp(tempoByte + 0x19, 25, 280);
            }
            if (voice->wSlideDir != 0) {
                e->globalVolume = iclamp(e->globalVolume + voice->wSlideDir * voice->wSlideAmount, 0, 0xff);
            }
        }
    }

    /* Release voices following their lane (release.c): the lane's slides and
     * portamento, and a fine slide's step glided across the row, as the
     * lane's own voice has them — before the pass below, where an FM
     * release's operators read their rack's pitch. layerPitchMod carries
     * the glide's share (a follower is no layer child). */
    for (i = 0; i < e->bgCount; i++) {
        TaudVoice *bg = e->bg[i];
        bool slid = false, portaJump = false, lagged;
        if (!bg->active || !bg->relFollow) continue;
        if (e->tickInRow > e->voices[iclamp(bg->sourceChannel, 0, TOTAL_VOICES - 1)].cellTick) {
            pitch_motion_tick(e, bg, &slid, &portaJump);
        }
        lagged = fine_slide_share(e, bg, false);
        bg->layerPitchMod = dclamp(bg->noteVal + bg->fineSlideLag, 0x20, 0xffff) - bg->noteVal;
        bg->pitchModDelta = bg->layerPitchMod;
        bg->pitchGlide = lagged || (slid && !portaJump) ? PITCH_GLIDE_SLIDE
                       : portaJump ? PITCH_GLIDE_NOTE : PITCH_GLIDE_MOVE;
    }

    /* The background voices: a layer child or an operator takes its parent's
     * pitch, level and place; a ghost keeps its own. */
    for (i = e->bgCount - 1; i >= 0; i--) {
        TaudVoice *bg = e->bg[i];
        if (!bg->active) continue;
        if (bg->isLayerChild && !follow_parent(e, bg)) { te_bg_remove_at(e, i); continue; }
        compose_voice(e, bg, bg->noteVal + bg->layerPitchMod);
    }
}

/* The clocks a tick moves on as it ENDS (§6 "The clocks"): the envelopes and the fadeout,
 * each with the slope that glides it over the tick to come, the sample
 * modifications, and the pool's housekeeping. A note struck at the boundary
 * this runs before keeps its envelopes' first values for its first tick. */
void te_apply_tracker_tick(TaudEngine *e)
{
    double tickSec = 2.5 / TE_TICK_BPM(e);
    double spt = e->rate * tickSec;
    int vi, i;

    tempo_glide_step(e, tickSec);
    te_release_tick(e, tickSec);

    for (vi = 0; vi < TOTAL_VOICES; vi++) {
        TaudVoice *voice = &e->voices[vi];
        if (!voice->active && !voice->ranOut && voice->noteDelayTick < 0 && voice->noteActionTick < 0) continue;

        /* (Ahead of the fade, which may wait for the envelope's end: te_fading.) */
        te_advance_envelope(e, voice, tickSec);
        voice->envVolStep = spt > 0.0 ? (voice->envVolume - voice->envVolMix) / spt : 0.0;
        /* The mixer glides fadeoutMix to the new value across the tick, so
         * the voice ends on the tick AFTER the multiplier reaches 0. (Out of
         * sample, the note's clocks go on: a Q strikes it where they are.) */
        if (voice->active || voice->ranOut) {
            if (te_fading(voice)) {
                int fadeStep = voice->activeFadeoutStep;
                if (fadeStep > 0) {
                    if (voice->fadeoutVolume <= 0.0) voice->active = voice->ranOut = false;
                    else voice->fadeoutVolume = dmax(voice->fadeoutVolume - fadeStep / 1024.0, 0.0);
                }
            }
            voice->fadeoutMixStep = spt > 0.0 ? (voice->fadeoutVolume - voice->fadeoutMix) / spt : 0.0;
            te_advance_pitch_envelope(voice, tickSec);
            te_advance_filter_envelope(voice, tickSec);
        }
    }

    /* PSG waveform auto-advance (§5.5.4): the tick's first quarter. The mixer
     * runs the other three at their own frames. */
    e->psgQuarter = 0;
    te_psg_quarter_pass(e);

    /* Sample modification (notefx 2 / 3), lane-clocked. */
    for (vi = 0; vi < TOTAL_VOICES; vi++) advance_sample_mod(e, &e->voices[vi]);
    for (i = 0; i < e->bgCount; i++) {
        if (e->bg[i]->isLayerChild) advance_sample_mod(e, e->bg[i]);
    }

    /* Background voices: a ghost, a layer child, an operator, a release. */
    for (i = e->bgCount - 1; i >= 0; i--) {
        TaudVoice *bg = e->bg[i];
        bool fading, fadedOut;
        /* Out of sample, but still part of the note its lane sounds: it waits
         * there for a retrigger (Q), its clocks going on. */
        if (!bg->active && !te_is_parked(e, bg)) { te_bg_remove_at(e, i); continue; }
        te_advance_envelope(e, bg, tickSec);
        bg->envVolStep = spt > 0.0 ? (bg->envVolume - bg->envVolMix) / spt : 0.0;
        te_advance_pitch_envelope(bg, tickSec);
        te_advance_filter_envelope(bg, tickSec);
        /* Faded out on an EARLIER tick: its glide to silence is done. */
        fading = te_fading(bg);
        fadedOut = fading && bg->fadeoutVolume <= 0.0;
        if (fading) {
            int fadeStep = bg->activeFadeoutStep;
            if (fadeStep > 0) bg->fadeoutVolume = dmax(bg->fadeoutVolume - fadeStep / 1024.0, 0.0);
        }
        bg->fadeoutMixStep = spt > 0.0 ? (bg->fadeoutVolume - bg->fadeoutMix) / spt : 0.0;
        if (fadedOut) {
            bg->active = false;
            te_bg_remove_at(e, i);
        }
    }
}
