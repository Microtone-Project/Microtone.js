/* Row processing + cue advance — port of row.js. */

#include "taud_internal.h"

/* The argument an Int0..IntF marker on this row carries: the first `:`. */
static int interrupt_arg_of(const TaudEngine *e, const TaudCell *row)
{
    if (row->effect == OP_COLON) return row->effectArg & 0xffff;
    if (e->ts_wideCells && row->effect2 == OP_COLON) return row->effectArg2 & 0xffff;
    return 0;
}

/* This row's S $Dxny argument (first slot wins), or -1. */
static int s_delay_arg(const TaudEngine *e, const TaudCell *row)
{
    if (row->effect == OP_S && ((row->effectArg >> 12) & 0xf) == 0xd) return row->effectArg;
    if (e->ts_wideCells && row->effect2 == OP_S && ((row->effectArg2 >> 12) & 0xf) == 0xd) return row->effectArg2;
    return -1;
}

/* This row's ditto (7 $xxyy) argument, the first slot's before the second's,
 * or 0. */
static int ditto_arg(const TaudEngine *e, const TaudCell *row)
{
    if (row->effect == OP_7 && row->effectArg != 0) return row->effectArg;
    if (e->ts_wideCells && row->effect2 == OP_7) return row->effectArg2;
    return 0;
}

/* Whether the row's note is where a glide goes: a G or L in either slot. */
static bool row_glides(const TaudEngine *e, const TaudCell *row)
{
    return row->effect == OP_G || row->effect == OP_L ||
           (e->ts_wideCells && (row->effect2 == OP_G || row->effect2 == OP_L));
}

static void schedule_dxny_action(const TaudEngine *e, TaudVoice *v, int sArg)
{
    int y;
    if (sArg < 0) return;
    y = sArg & 0xf;
    if (y == 0) return;
    v->noteActionTick = e->tickInRow + y;
    v->delayedAction = (sArg >> 4) & 0xf;
}

/* The patch an instrument byte re-binds a SOUNDING note to (no trigger: the
 * byte alone, or a glide naming its instrument). It is the struck note's, not
 * that of the pitch a slide has brought the lane to: a note bent into the next
 * zone keeps its sample, as in FastTracker 2 and Impulse Tracker, which go by
 * the key (IT_MUSIC.ASM PreInitCommand reads the channel's Nte). It takes no
 * turn. In round robin and random (§9.11) a note re-bound to the instrument it
 * is playing keeps the alternative it sounds, when that one still contains it,
 * rather than the next turn's; first match is the first patch, as always. */
static const TaudPatch *rebind_patch(TaudEngine *e, const TaudVoice *v, int instId, int vol)
{
    const TaudInst *inst = &e->instruments[instId];
    const TaudPatch *cur;
    if (inst->patchMode != PATCH_MODE_FIRST && v->active && v->instrumentId == instId &&
            (cur = te_patch_at(inst, v->activePatchIndex)) != NULL && !cur->fallback &&
            te_pitch_in_range(v->struckNote, cur->pitchStart, cur->dLo, cur->pitchEnd, cur->dHi) &&
            te_vol_in_range(vol, cur->volumeStart, cur->vLo, cur->volumeEnd, cur->vHi)) {
        return cur;
    }
    return te_inst_resolve_patch(inst, v->struckNote, vol);
}

/* An instrument number holds the note that sounds: at `volume`, its key-off and
 * its fade undone. */
static void hold_note_at(TaudVoice *v, int volume)
{
    v->noteVolume = volume;
    v->rowVolume = volume;
    v->keyOff = false;
    v->noteFading = false;
    v->fadeoutVolume = 1.0;
    v->fadeoutMix = 1.0;
    v->fadeoutMixStep = 0.0;
}

/* "Instrument byte without retrigger" (no-note-inst and porta+inst rows). */
static void apply_instrument_change(TaudEngine *e, TaudVoice *v, const TaudInst *newInst,
                                    const TaudPatch *newPatch, bool reAttack, bool mayCarry)
{
    const TaudInst *formantChip;
    const TaudFormantPatch *tract;
    v->struckVol = te_zone_vol(e, v->noteVolume);   /* what newPatch was found by */
    te_apply_active_sample(v, newInst, newPatch);
    te_loops_start(v);
    v->invertWritePos = 0;      /* ProTracker's sample number, with a note or without (§8.4) */
    /* A formant instrument sung from a chip instrument takes the chip's C2SPD
     * where its sample's rate would be, as on a trigger (trigger.c). */
    formantChip = newInst->formant != NULL ? te_formant_chip_source(e, newInst) : NULL;
    if (formantChip != NULL) v->activeSamplingRate = te_formant_chip_rate(formantChip);
    /* An OPL voice takes the new patch onto the channel it is sounding; on a
     * porta row the instrument byte re-attacks its envelopes without
     * restarting the phase (§5.5.2). A sampled note handed an OPL instrument
     * gets a fresh channel, keyed at the note it is already playing. */
    if (newInst->opl != NULL && v->opl != NULL) {
        v->opl->patch = newInst->opl;
        v->opl->gen = -1;
        if (reAttack) te_opl_reattack(v->opl);
    } else if (newInst->opl != NULL) {
        v->opl = &v->oplStore;
        te_opl_state_init(v->opl);
        te_opl_key_on(v->opl, newInst->opl, false);
    } else {
        v->opl = NULL;
    }
    /* A PSG pair takes a new patch the same way, its internal status kept. */
    if (newInst->psg != NULL && v->psg != NULL) {
        v->psg->patch = newInst->psg;
        v->psg->gen = -1;
        if (reAttack) te_psg_reattack(v->psg);
    } else if (newInst->psg != NULL) {
        v->psg = &v->psgStore;
        te_psg_state_init(v->psg);
        te_psg_key_on(v->psg, newInst->psg, false);
    } else {
        v->psg = NULL;
    }
    /* A formant voice keeps saying its syllable under the new record's tract;
     * a sampled note handed one starts its tract at the vowel. Its source
     * follows the record, a chip channel taking a new patch where it stands.
     *
     * A LYRIC instrument's byte starts its lyrics over. The tract it hands
     * over is the syllable the note is already singing, when that is one of
     * this instrument's; otherwise its first syllable. */
    tract = newInst->formant;
    if (newInst->lyric != NULL) {
        const TaudFormantPatch *cur = v->formant != NULL ? v->formant->patch : NULL;
        v->lyricPos = 0;
        tract = cur != NULL && cur->lyricOf == newInst->formant ? cur : &newInst->lyric[0];
    }
    if (newInst->formant != NULL && v->formant != NULL) {
        te_formant_relatch(e, v->formant, tract);
        te_formant_relatch_source(v->formant, formantChip);
    } else if (newInst->formant != NULL) {
        v->formant = &v->formantStore;
        te_formant_state_init(v->formant);
        te_formant_start_at_vowel(e, v->formant, tract, false);
        te_formant_key_source(v->formant, formantChip);
    } else {
        v->formant = NULL;
    }
    hold_note_at(v, te_row_volume_from_default(newInst, newPatch, e->volMax));
    if (!reAttack) return;
    if (!(mayCarry && te_env_carry(v->activeVolEnvLoop))) {
        v->envIndex = 0;
        v->envTimeSec = 0.0;
        v->envVolume = dclamp(v->activeVolEnv[0].value / (double)v->activeVolEnvMax, 0.0, 1.0);
    }
    v->hasPanEnv = te_env_present(v->activePanEnvLoop);
    if (!(mayCarry && te_env_carry(v->activePanEnvLoop))) {
        v->envPanIndex = 0;
        v->envPanTimeSec = 0.0;
        v->envPan = v->activePanEnv[0].value / 255.0;
    }
    if (!v->hasPitchEnv) {
        v->envPitchValue = PITCH_ENV_REST; v->envPitchIndex = 0; v->envPitchTimeSec = 0.0;
    } else if (!(mayCarry && te_env_carry(v->activePitchEnvLoop))) {
        v->envPitchValue = te_seed_pf_role(v->activePitchEnv, v->activePitchEnvLoop,
            v->activePitchEnvSustain, &v->envPitchIndex, &v->envPitchTimeSec);
    }
    if (!v->hasFilterEnv) {
        v->envFilterValue = 0.5; v->envFilterIndex = 0; v->envFilterTimeSec = 0.0;
    } else if (!(mayCarry && te_env_carry(v->activeFilterEnvLoop))) {
        v->envFilterValue = te_seed_pf_role(v->activeFilterEnv, v->activeFilterEnvLoop,
            v->activeFilterEnvSustain, &v->envFilterIndex, &v->envFilterTimeSec);
    }
}

int te_cue_row_limit(const TaudCue *c)
{
    int a = c->inst0.type == INST_PATLEN || c->inst0.type == INST_HALTAT ? c->inst0.rows : 64;
    int b = c->inst1.type == INST_PATLEN || c->inst1.type == INST_HALTAT ? c->inst1.rows : 64;
    return imin(a, b);
}

/* Whether either slot holds the plumbing command Z `arg`. */
static bool row_says(const TaudEngine *e, const TaudCell *row, int arg)
{
    return (row->effect == OP_Z && row->effectArg == arg) ||
           (e->ts_wideCells && row->effect2 == OP_Z && row->effectArg2 == arg);
}

#define PLUMB_TAKE_SAMPLE 0xd100    /* the row's instrument, without a strike */
#define PLUMB_AT_ONCE 0xd110        /* …instrument numbers act on their row again */
#define PLUMB_AT_LOOP 0xd111        /* …and from here on at the end of the loop */
#define PLUMB_KEEP_ENVELOPES 0xdfff /* the row's note keeps the envelopes, key-off and fade of the one that sounds */

/* `v`'s sample has changed under it (from one of `wasRate`, `wasDetune`) and
 * its rate has not: the lane's pitch moves to the note at which the new sample
 * runs as fast. Returns how far. */
static double keep_rate(TaudVoice *v, int wasRate, double wasDetune)
{
    double shift;
    if (wasRate <= 0 || v->activeSamplingRate <= 0) return 0.0;
    shift = 4096.0 * js_log2((double)wasRate / v->activeSamplingRate) + wasDetune - v->activeSampleDetune;
    v->noteVal = dclamp(v->noteVal + shift, 0x20, 0xffff);
    v->basePitch = v->noteVal;
    v->amigaPeriod = -1.0;
    v->linearFreq = -1.0;
    return shift;
}

/* Z $D100: `v`, sounding on, plays the sample `inst` has for `note` — its patch,
 * from its start — at the rate the last one ran at. What changes is where the
 * lane's pitch stands: the note at which the new sample runs as fast. (Impulse
 * Tracker's glide onto another sample: InitCommandG16 loads it and leaves the
 * frequency, IT_M_EFF.INC.) `wasRate`, `wasDetune`: the sample it leaves. */
static void take_sample(TaudEngine *e, TaudVoice *v, int wasRate, double wasDetune)
{
    if (v->opl != NULL || v->psg != NULL || v->formant != NULL) return;     /* no sample to start */
    keep_rate(v, wasRate, wasDetune);
    te_restart_voice(e, v);
}

/* Whether the sample of `inst`, or of its `patch`, goes round for this voice. */
static bool goes_round(const TaudVoice *v, const TaudInst *inst, const TaudPatch *patch)
{
    int mode = patch != NULL ? patch->loopMode : inst->loopMode;
    return ((mode & 3) == 1 || (mode & 3) == 2) && !((mode & 0x04) != 0 && v->keyOff);
}

/* Z $D111: the instrument that waits comes in on `v`. `over` ≥ 0 is the end of
 * the pass it waited for, that many frames gone by: its sample plays on from
 * its LOOP, as the Amiga reads the pointers ProTracker has left it, or if it
 * has none nothing does, and the instrument goes on waiting (false: the voice
 * runs out). `over` < 0 is a restart, which has it whole and sets the playhead
 * itself. The rate stands, so the lane's pitch moves with the sample's own, and
 * with it the note a glide is on its way to. */
bool te_take_waiting(TaudEngine *e, TaudVoice *v, double over)
{
    const TaudInst *inst = &e->instruments[v->takeInst];
    const TaudPatch *patch = te_inst_resolve_patch(inst, v->takeNote >= 0.0 ? v->takeNote : v->struckNote,
                                                   te_zone_vol(e, v->noteVolume));
    int wasRate = v->activeSamplingRate;
    double wasDetune = v->activeSampleDetune, shift;
    if (over >= 0.0 && !goes_round(v, inst, patch)) return false;
    if (v->takeNote >= 0.0) v->struckNote = v->takeNote;    /* the key of the sample there is now */
    v->instrumentId = v->takeInst;
    v->takeInst = 0;
    v->layerInst = 0;       /* no longer a layer's note (§12.4 Routing) */
    v->struckVol = te_zone_vol(e, v->noteVolume);
    te_apply_active_sample(v, inst, patch);
    te_loops_start(v);
    v->funkPos = -1;
    v->funkWindow = -1;
    v->modFunkWindow = -1;
    shift = keep_rate(v, wasRate, wasDetune);
    if (v->tonePortaTarget >= 0) v->tonePortaTarget = dclamp(v->tonePortaTarget + shift, 0x20, 0xffff);
    if (over >= 0.0) {
        v->samplePos = v->activeSampleLoopStart + fmod(over, dmax(v->activeSampleLoopEnd - v->activeSampleLoopStart, 1.0));
        v->forward = true;
    }
    return true;
}

/* An instrument number on a lane under Z $D111: its volume counts now, the
 * instrument from the end of the loop on. A voice out of sample, or on an
 * instrument without one, has no loop to wait for. `note`: the row's, or -1. */
static void wait_for_loop(TaudEngine *e, TaudVoice *v, int instId, double note)
{
    const TaudInst *inst = &e->instruments[instId];
    const TaudPatch *patch = te_inst_resolve_patch(inst, note >= 0.0 ? note : v->struckNote, te_zone_vol(e, v->noteVolume));
    v->takeInst = instId;
    v->takeNote = note;
    v->invertWritePos = 0;
    hold_note_at(v, te_row_volume_from_default(inst, patch, e->volMax));
    if ((v->ranOut || v->activeSampleLength <= 0 || v->activeSamplingRate <= 0) && te_take_waiting(e, v, 0.0)) {
        te_wake_voice(e, v);
    }
}

/* Whether the row's instrument number waits so: a sampled note's, for another
 * sample's instrument. */
static bool number_waits(const TaudEngine *e, const TaudVoice *v, int instId)
{
    const TaudInst *inst = &e->instruments[instId];
    return v->takesAtLoop && instId != 0 && (v->active || v->ranOut) && !v->metaForeground && v->fmRig == NULL &&
        v->opl == NULL && v->psg == NULL && v->formant == NULL &&
        !inst_is_meta(inst) && !inst_is_chip(inst) && inst->formant == NULL;
}

/* An instrument number beside a key-off, a cut, a fade or another sentinel is
 * the next note's; of the one let go it sets the volume, as FastTracker 2
 * (getNewNote) and Impulse Tracker (InitNoCommand7) do, and undoes nothing. */
static void number_beside_sentinel(TaudEngine *e, TaudVoice *v, const TaudInst *inst)
{
    if (inst_is_meta(inst)) return;     /* it has no one volume */
    v->noteVolume = te_row_volume_from_default(inst,
        te_inst_resolve_patch(inst, v->struckNote, te_zone_vol(e, v->noteVolume)), e->volMax);
    v->rowVolume = v->noteVolume;
    if (inst->lyric != NULL) v->lyricPos = 0;   /* every number starts the lyrics over */
}

/* What lane vi's cell does as it begins: the row's first tick, or the tick its
 * S $Dx names. `again` is a pattern delay's repetition of a cell without one. */
static void begin_cell(TaudEngine *e, int vi, const TaudCell *row, bool again)
{
    TaudVoice *voice = &e->voices[vi];
    int sArg = s_delay_arg(e, row), ext1 = 0, ext2 = 0;
    bool hasExt1 = false, hasExt2 = false, toneG, take, waits;
    double note;

    voice->cellTick = e->tickInRow;
    voice->strikeKeeps = row_says(e, row, PLUMB_KEEP_ENVELOPES);
    take = row_says(e, row, PLUMB_TAKE_SAMPLE) && voice->active && !voice->metaForeground && voice->fmRig == NULL;
    if (row_says(e, row, PLUMB_AT_LOOP)) voice->takesAtLoop = true;
    else if (row_says(e, row, PLUMB_AT_ONCE)) voice->takesAtLoop = false;
    waits = !take && number_waits(e, voice, row->instrment);

    /* ── Controllers (! @ # $ % ^): before the note, which is struck, or
     * let go, under them ── */
    te_ctl_row(e, vi, row);
    if (e->fx != NULL) te_fx_cell(e, vi, row, again);

    /* ── Note ── */
    toneG = row_glides(e, row);
    note = te_cell_note(row);
    /* The number is the lane's from here on, a metainstrument's too, which
     * changes nothing of a note it does not strike. */
    if (!again && row->instrment != 0) voice->laneInst = row->instrment;

    /* A pattern delay's repetition re-runs the row's tick-0 events but
     * strikes nothing (spec §2.1 step 1; Impulse Tracker runs a repeat's
     * effects alone, IT_MUSIC.ASM UpdateEffectData, and FT2 reads notes only
     * when its delay counter is 0): no note, sentinel, interrupt or instrument byte acts
     * again. A row under a note delay is the exception — S $Dx plays its cell
     * on every repetition — and so is the row's S $D0ny action, a tick event. */
    if (again) {
        schedule_dxny_action(e, voice, sArg);
    } else if (note == 0x0000) {
        /* (The first slot's alone: a compiler puts a slide beside a lone
         * number in the second, where it bends the note and strikes nothing.) */
        bool pitchFx = row->effect == OP_E || row->effect == OP_F || row->effect == OP_G;
        if (waits) {
            wait_for_loop(e, voice, row->instrment, -1.0);
        } else if (row->instrment != 0 && pitchFx && voice->noteVal >= 0x20 && !take) {
            int trigVol = row->volumeEff == 0 ? row->volume : -1;
            te_apply_duplicate_check(e, vi, row->instrment, voice->noteVal);
            te_maybe_spawn_background_for_nna(e, voice, vi, row->instrment);
            te_trigger_meta_or_note(e, voice, vi, voice->noteVal, row->instrment, trigVol, true, false);
        } else if (row->instrment != 0 && !inst_is_meta(&e->instruments[row->instrment])) {
            const TaudInst *newInst;
            const TaudPatch *newPatch;
            int wasRate = voice->activeSamplingRate;
            double wasDetune = voice->activeSampleDetune;
            newPatch = rebind_patch(e, voice, row->instrment, te_zone_vol(e, voice->noteVolume));
            voice->instrumentId = row->instrment;
            voice->takeInst = 0;
            voice->layerInst = 0;   /* no longer a layer's note (§12.4 Routing) */
            newInst = &e->instruments[voice->instrumentId];
            apply_instrument_change(e, voice, newInst, newPatch, false, false);
            if (take) take_sample(e, voice, wasRate, wasDetune);
        }
        schedule_dxny_action(e, voice, sArg);
    } else if (note == 0x0001) {
        /* (`^` names a tick of the row; a cell S $Dx held back has had its wait.) */
        if (voice->keyOffDelay > 0 && voice->cellTick == 0) voice->keyOffTick = voice->keyOffDelay;
        else te_key_off(e, voice, false);
        schedule_dxny_action(e, voice, sArg);
    } else if (note == 0x0002) {
        te_release_fire(e, voice);
        te_start_cut_ramp(e, voice);
        te_cut_layer_children(e, vi);
        schedule_dxny_action(e, voice, sArg);
    } else if (note == 0x0004) {
        te_start_fast_fade(e, voice);
        schedule_dxny_action(e, voice, sArg);
    } else if (note == 0x0003) {
        te_release_fire(e, voice);
        voice->noteFading = true;
        schedule_dxny_action(e, voice, sArg);
    } else if (note >= 0x0005 && note <= 0x000f) {
        /* reserved sentinel range */
    } else if (note >= 0x0010 && note <= 0x001f) {
        int k = (int)note - 0x0010;
        e->pendingInterrupts |= 1u << k;
        e->interruptArgs[k] = (uint16_t)interrupt_arg_of(e, row);
    } else {
        if (toneG && (voice->active || (waits && voice->ranOut))) {
            voice->tonePortaTarget = voice->metaForeground && voice->layerFixedNote >= 0
                ? -1
                : dclamp(note + voice->metaForegroundDetune, 0x20, 0xffff);
            te_release_follow_glide(e, vi, note);
            if (waits) {
                wait_for_loop(e, voice, row->instrment, note);
            } else if (row->instrment != 0 && !inst_is_meta(&e->instruments[row->instrment])) {
                bool mayCarry = !voice->keyOff && !voice->noteFading && row->instrment == voice->instrumentId;
                const TaudInst *newInst;
                const TaudPatch *newPatch;
                int wasRate = voice->activeSamplingRate;
                double wasDetune = voice->activeSampleDetune;
                newInst = &e->instruments[row->instrment];
                newPatch = take ? te_inst_resolve_patch(newInst, note, te_zone_vol(e, voice->noteVolume))
                                : rebind_patch(e, voice, row->instrment, te_zone_vol(e, voice->noteVolume));
                voice->instrumentId = row->instrment;
                voice->takeInst = 0;
                voice->layerInst = 0;   /* no longer a layer's note (§12.4 Routing) */
                apply_instrument_change(e, voice, newInst, newPatch, true, mayCarry);
                if (take) {
                    voice->struckNote = note;   /* the key of the sample it takes */
                    take_sample(e, voice, wasRate, wasDetune);
                }
            }
            /* A glide triggers nothing, but its row's S $Dxny action is
             * still the row's: $n, $y ticks after tick $x. */
            schedule_dxny_action(e, voice, sArg);
        } else if (toneG && row->instrment == 0 && te_release_following(e, vi)) {
            /* The lane's note was let go, and sounds on through its
             * release (§5.10): a portamento of that note, which bends
             * the release and strikes nothing. */
            te_release_follow_glide(e, vi, note);
            schedule_dxny_action(e, voice, sArg);
        } else {
            int trigVol = row->volumeEff == 0 ? row->volume : -1;
            te_apply_duplicate_check(e, vi, row->instrment, note);
            te_maybe_spawn_background_for_nna(e, voice, vi, row->instrment);
            /* toneG here = a G/L on a silent lane: it triggers, but as a
             * glide (a lyric instrument's syllable, trigger.c lyric_trigger). */
            if (e->fx == NULL || toneG || !te_fx_strike(e, vi, note, row->instrment, trigVol)) {
                te_trigger_meta_or_note(e, voice, vi, note, row->instrment, trigVol, true, toneG);
            }
            schedule_dxny_action(e, voice, sArg);
        }
    }

    if (e->fx != NULL) te_fx_commands(e, vi);
    if (!again && row->instrment != 0 && note != 0x0000 && note < 0x0020) {
        number_beside_sentinel(e, voice, &e->instruments[row->instrment]);
    }

    /* Q counts from a note on its row (tick.c retrigger_tick). */
    voice->retrigLoad = note >= 0x0020 && !again;

    /* ── Volume / pan columns ── a pattern delay's repetition keeps their
     * running slides and takes no SET and no fine slide again (Impulse
     * Tracker: IT_MUSIC.ASM UpdateEffectData re-runs the effect alone). */
    if (!again || row->volumeEff == 1 || row->volumeEff == 2) {
        te_apply_vol_column(e, voice, row->volume, row->volumeEff);
    }
    if (!again || row->panEff == 1 || row->panEff == 2) {
        if (e->ts_wideCells) te_apply_pan_column_wide(e, voice, row);
        else te_apply_pan_column(e, voice, row->pan, row->panEff);
    }

    /* ── Effect columns (a `:` hands its argument to the other slot) ── */
    if (e->ts_wideCells) {
        if (row->effect == OP_COLON && row->effect2 != OP_COLON) { ext2 = row->effectArg; hasExt2 = true; }
        else if (row->effect2 == OP_COLON && row->effect != OP_COLON) { ext1 = row->effectArg2; hasExt1 = true; }
    }
    te_apply_effect_row(e, voice, vi, row->effect, row->effectArg, ext1, hasExt1);
    te_release_follow_effect(e, voice, vi, row->effect);
    if (e->ts_wideCells && row->effect2 != 0) {
        te_apply_effect_row(e, voice, vi, row->effect2, row->effectArg2, ext2, hasExt2);
        te_release_follow_effect(e, voice, vi, row->effect2);
    }
}

/* Whether a cell under S $Dx has anything to hold back beside its action. */
static bool cell_waits(const TaudEngine *e, const TaudCell *row)
{
    bool own1 = row->effect == OP_S && ((row->effectArg >> 12) & 0xf) == 0xd;
    int other = own1 ? (e->ts_wideCells ? row->effect2 : OP_NONE) : row->effect;
    return te_cell_note(row) != 0.0 || row->instrment != 0 || other != OP_NONE ||
           row->volumeEff == 0 || row->volume != 0 ||
           row->panEff == 0 || (e->ts_wideCells ? row->azimuth : row->pan) != 0;
}

/* The cell lane vi's S $Dx held back, on its tick: THE ROW IS DELAYED, note,
 * instrument, columns and the other effect alike (Impulse Tracker's SDx, which
 * reads nothing of a cell until then: IT_M_EFF.INC InitCommandSDx). */
void te_begin_delayed_cell(TaudEngine *e, int vi)
{
    e->voices[vi].noteDelayTick = -1;
    begin_cell(e, vi, &e->voices[vi].delayedCell, false);
}

/* Row `n` says `7 $xxyy` (`arg`; 0 is none): the $xx rows before it, $yy times
 * over from here on. One with nothing to repeat leaves the last one standing. */
static void arm_ditto(TaudVoice *voice, int arg, int n, int patLen)
{
    int length = (arg >> 8) & 0xff, repeats = arg & 0xff;
    if (length == 0 || repeats == 0 || length > n) return;
    voice->dittoSourceStart = n - length;
    voice->dittoLength = length;
    voice->dittoEndRow = imin(n + length * repeats - 1, patLen - 1);
    voice->dittoActive = true;
}

/* What a row under a ditto plays: its own cell `raw`, each field it leaves empty
 * taken from the row it repeats, `src`. The two effect slots are a field each, a
 * `7` in either as good as none. A `:` belongs to the command beside it: the
 * source's come as a pair, and only where the row has no effect of its own. */
static void ditto_cell(const TaudEngine *e, TaudCell *out, const TaudCell *raw, const TaudCell *src)
{
    bool wide = e->ts_wideCells;
    bool volIsSet = !(raw->volumeEff == 3 && raw->volume == 0);
    bool panIsSet = wide ? !(raw->panEff == 3 && raw->azimuth == 0 && raw->elevation == 0)
                         : !(raw->panEff == 3 && raw->pan == 0);
    /* A slot is written where any of it is: `0 $xxxx` is a command that does
     * nothing, and says so in the place of the source's. */
    bool own1 = (raw->effect != 0 || raw->effectArg != 0) && !(raw->effect == OP_7 && raw->effectArg != 0);
    bool own2 = wide && (raw->effect2 != 0 || raw->effectArg2 != 0) && !(raw->effect2 == OP_7 && raw->effectArg2 != 0);
    bool paired = wide && (src->effect == OP_COLON || src->effect2 == OP_COLON);
    bool lends = !(paired && (own1 || own2));
    /* The note travels whole: its word and its sixteenths. */
    const TaudCell *note = raw->note != 0 ? raw : src;
    const TaudCell *vol = volIsSet ? raw : src, *pan = panIsSet ? raw : src;

    *out = *raw;
    out->note = note->note;
    out->noteFine = note->noteFine;
    out->noteFrac = note->noteFrac;
    out->instrment = raw->instrment != 0 ? raw->instrment : src->instrment;
    out->volume = vol->volume;
    out->volumeEff = vol->volumeEff;
    out->pan = pan->pan;
    out->panEff = pan->panEff;
    out->azimuth = pan->azimuth;
    out->elevation = pan->elevation;
    if (!own1) {
        bool from = lends && src->effect != OP_7;
        out->effect = from ? src->effect : 0;
        out->effectArg = from ? src->effectArg : 0;
    }
    if (!own2) {
        bool from = wide && lends && src->effect2 != OP_7;
        out->effect2 = from ? src->effect2 : 0;
        out->effectArg2 = from ? src->effectArg2 : 0;
    }
}

/* The cue's row on every lane; with `over`, an empty one in its place. */
static void apply_row(TaudEngine *e, bool over)
{
    static const TaudCell nothing = { .volumeEff = 3, .panEff = 3 };
    const TaudCue *cue = te_cue_at(e, e->cuePos);
    int channels = te_channel_count(e), vi;
    if (!e->patternDelayActive) e->sexWinningChannel = -1;
    e->finePatternDelayExtra = 0;

    for (vi = 0; vi < channels; vi++) {
        int patNum = cue->raw[vi] & 0x7fff;
        int patIdx, n, dittoArmRow, sArg, delay;
        const TaudCell *rows, *rawRow, *row;
        TaudCell dittoRow;
        TaudVoice *voice;

        if (patNum == PATTERN_EMPTY) continue;
        patIdx = iclamp(patNum, 0, NUM_PATTERNS - 1);
        rows = te_pattern_read(e, patIdx);
        rawRow = &rows[e->rowIndex];
        voice = &e->voices[vi];

        /* ── Pattern Ditto (effect 7) row-time expansion ── */
        n = e->rowIndex;
        if (!over) arm_ditto(voice, ditto_arg(e, rawRow), n, te_cue_row_limit(cue));

        dittoArmRow = voice->dittoSourceStart + voice->dittoLength;
        if (over) {
            row = &nothing;
        } else if (voice->dittoActive && n >= dittoArmRow && n <= voice->dittoEndRow) {
            int rel = (n - voice->dittoSourceStart) % voice->dittoLength;
            ditto_cell(e, &dittoRow, rawRow, &rows[voice->dittoSourceStart + rel]);
            row = &dittoRow;
        } else {
            row = rawRow;
        }

        /* Reset per-row transient state. */
        voice->cutAtTick = -1;
        voice->noteDelayTick = -1;
        voice->noteActionTick = -1;
        voice->delayedAction = -1;
        voice->slideMode = 0;
        voice->slideArg = 0;
        voice->volSlide = 0;
        voice->invertOnRow = voice->funkOnRow = false;
        voice->arpActive = false;
        voice->tremorOn = 0;
        voice->vibratoActive = false;
        voice->tremoloActive = false;
        voice->panbrelloActive = false;
        voice->retrigActive = false;
        voice->cellTick = 0;
        voice->keyOffTick = -1;
        voice->keyOffDelay = -1;
        voice->rowRelVel = -1;
        voice->retrigLoad = false;
        voice->strikeKeeps = false;
        te_release_follow_row_start(e, vi);
        voice->tempoSlideDir = 0;
        voice->wSlideDir = 0;
        voice->volColSlideUp = 0; voice->volColSlideDown = 0;
        voice->panColSlideRight = 0; voice->panColSlideLeft = 0;
        voice->chanPanSlideRight = 0; voice->chanPanSlideLeft = 0;
        voice->spatialSlideActive = false;
        voice->nSlideDir = 0;
        voice->rowEffect = row->effect;
        voice->rowEffectArg = row->effectArg;
        voice->rowVolume = voice->noteVolume;

        sArg = s_delay_arg(e, row);
        delay = sArg < 0 ? 0 : (sArg >> 8) & 0xf;
        if (delay == 0) {
            begin_cell(e, vi, row, e->patternDelayActive);
        } else if (cell_waits(e, row)) {
            voice->noteDelayTick = delay;
            voice->delayedCell = *row;
        } else if ((sArg & 0xf) != 0) {     /* its action alone, for the note that sounds */
            voice->noteActionTick = delay + (sArg & 0xf);
            voice->delayedAction = (sArg >> 4) & 0xf;
        }
    }
}

void te_apply_tracker_row(TaudEngine *e) { apply_row(e, false); }

/* The one row te_play_row asked for is over. What it struck rings on as over
 * empty rows, with the transport stopped: an audition, to everything that asks.
 * The position stays, and te_play_row goes on from it. */
void te_hold_row(TaudEngine *e)
{
    apply_row(e, true);
    e->rowStep = ROW_STEP_HELD;
    e->isPlaying = false;
    e->jamActive = e->jamTails = true;
}

static bool cue_is_halt(const TaudCue *c)
{
    return c->inst0.type == INST_HALT || c->inst0.type == INST_HALTAT ||
           c->inst1.type == INST_HALT || c->inst1.type == INST_HALTAT;
}

static const TaudPlayInst *cue_flow_instruction(const TaudCue *c)
{
    static const TaudPlayInst nop = { INST_NOP, 0, 0 };
    int t0 = c->inst0.type, t1 = c->inst1.type;
    if (t0 == INST_GOBACK || t0 == INST_SKIP || t0 == INST_JUMP) return &c->inst0;
    if (t1 == INST_GOBACK || t1 == INST_SKIP || t1 == INST_JUMP) return &c->inst1;
    return &nop;
}

static void advance_tracker_cue(TaudEngine *e)
{
    const TaudCue *cue = te_cue_at(e, e->cuePos);
    const TaudPlayInst *instr;
    if (cue_is_halt(cue)) { e->isPlaying = false; return; }
    instr = cue_flow_instruction(cue);
    switch (instr->type) {
    case INST_GOBACK: e->cuePos = imax(e->cuePos - instr->arg, 0); break;
    case INST_SKIP: e->cuePos = imin(e->cuePos + instr->arg, NUM_CUES - 1); break;
    case INST_JUMP: e->cuePos = iclamp(instr->arg, 0, NUM_CUES - 1); break;
    default: e->cuePos = imin(e->cuePos + 1, NUM_CUES - 1); break;
    }
    e->position = e->cuePos;
}

void te_reconstruct_ditto_state(TaudEngine *e, int startRow)
{
    const TaudCue *cue = te_cue_at(e, e->cuePos);
    int patLen = te_cue_row_limit(cue);
    int limit = imin(startRow, patLen);
    int channels = te_channel_count(e), vi, n;
    for (vi = 0; vi < channels; vi++) {
        TaudVoice *voice = &e->voices[vi];
        int patNum;
        const TaudCell *rows;
        voice->dittoActive = false;
        voice->dittoSourceStart = 0;
        voice->dittoLength = 0;
        voice->dittoEndRow = 0;
        patNum = cue->raw[vi] & 0x7fff;
        if (patNum == PATTERN_EMPTY) continue;
        rows = te_pattern_read(e, iclamp(patNum, 0, NUM_PATTERNS - 1));
        for (n = 0; n < limit; n++) {
            arm_ditto(voice, ditto_arg(e, &rows[n]), n, patLen);
        }
    }
}

void te_reset_pattern_loop_state(TaudEngine *e)
{
    int i;
    for (i = 0; i < TOTAL_VOICES; i++) {
        TaudVoice *v = &e->voices[i];
        v->loopStartRow = 0;
        v->loopCount = 0;
        v->dittoActive = false;
        v->dittoSourceStart = 0;
        v->dittoLength = 0;
        v->dittoEndRow = 0;
    }
}

/* Advance to the next row: pending B/C jumps and pattern-delay repeats. */
void te_advance_row(TaudEngine *e)
{
    te_advance_row_position(e);
    te_apply_tracker_row(e);
}

/* advanceRow's first half: move to the row that plays next — the same row
 * again while a pattern delay repeats it, else wherever a pending jump or the
 * cue's end sends it — without applying it. */
void te_advance_row_position(TaudEngine *e)
{
    int pendingB, pendingC;
    bool pendingLocal;
    if (e->patternDelayRemaining > 0) {
        e->patternDelayRemaining--;
        e->patternDelayActive = true;
        return;
    }
    e->patternDelayActive = false;

    pendingB = e->pendingOrderJump;
    pendingC = e->pendingRowJump;
    pendingLocal = e->pendingRowJumpLocal;
    e->pendingOrderJump = -1;
    e->pendingRowJump = -1;
    e->pendingRowJumpLocal = false;

    if (pendingB >= 0) {
        e->cuePos = imin(pendingB, NUM_CUES - 1);
        e->rowIndex = pendingC >= 0 ? pendingC : 0;
        e->position = e->cuePos;
        te_reset_pattern_loop_state(e);
    } else if (pendingC >= 0 && pendingLocal) {
        e->rowIndex = iclamp(pendingC, 0, 63);
    } else if (pendingC >= 0) {
        advance_tracker_cue(e);
        e->rowIndex = iclamp(pendingC, 0, 63);
        te_reset_pattern_loop_state(e);
    } else {
        e->rowIndex++;
        if (e->rowIndex >= te_cue_row_limit(te_cue_at(e, e->cuePos))) {
            e->rowIndex = 0;
            advance_tracker_cue(e);
            te_reset_pattern_loop_state(e);
        }
    }
}
