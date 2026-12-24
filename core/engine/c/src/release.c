/* Release triggers — the `IRel` section (file format §9.22, engine spec
 * §5.10, item 404).
 *
 * An instrument may name a RELEASE INSTRUMENT, sounded when its note is let
 * go: a piano's damper, a string's fret noise, the breath after a brass note.
 * A lane's note is ARMED when it is struck (te_release_arm, from
 * te_trigger_meta_or_note: the voice the note was struck on carries what the
 * release needs), and FIRED once, at the first musical event that lets it go
 * (te_release_fire): a key-off, a fade or a cut — by the pattern in any of its
 * forms, by a New Note Action, a past-note action or a duplicate check, by a
 * new note struck on the lane, by a lifted audition key. The release then
 * sounds as voices of its own in the background pool, beside whatever the
 * lane plays next (trigger.c te_trigger_release_note).
 *
 * The KEY flag fires it when the note's KEY leaves the lane even though the
 * note sounds on — a New Note Action of "continue" or a Q retrigger's hand-off
 * (te_release_key), Taud's sustain pedal; without it such a note keeps its
 * release until it is itself released in the background (S $71, S $72, …).
 * The LIVE flag drops the release of a note that has already fallen silent.
 *
 * A release fired from the lane's own note FOLLOWS the lane's pitch
 * commands — the row's E and F slides, coarse and fine, and its G or L
 * portamento, aimed at the row's note plus the release's own place against
 * the note — until the lane strikes a new note (te_release_unfollow): the
 * bend a player gives the string after the key is let go reaches what is
 * still ringing. The released note SOUNDS ON through its release: a G or L
 * with a note and no instrument, on a lane whose own voice has gone quiet
 * while a release follows it, is that note's portamento — it bends the
 * release and triggers nothing (row.c). With an instrument it is a strike,
 * as any note with an instrument is: the instrument from its start, armed
 * afresh, the old release left ringing where it is (te_trigger_meta_or_note).
 *
 * What does not count, and disarms instead: a stop, a seek, a reset, the
 * polyphony limit taking a voice, an audition stopped (rather than lifted). A
 * release is never armed itself (a release instrument has no release).
 */

#include <string.h>

#include "taud_internal.h"

/* An instrument's `INam` entry: the `idx`th run of the table between $1E
 * separators (no entry = the empty name). */
static void name_of(const uint8_t *names, size_t len, int idx, const uint8_t **out, size_t *outLen)
{
    size_t p = 0, start;
    int n = 0;
    *out = names;
    *outLen = 0;
    if (names == NULL) return;
    while (n < idx) {
        while (p < len && names[p] != 0x1e) p++;
        if (p >= len) return;
        p++;
        n++;
    }
    start = p;
    while (p < len && names[p] != 0x1e) p++;
    *out = names + start;
    *outLen = p - start;
}

/* The guard (§9.22): CRC-16/CCITT-FALSE over the instrument's name, $1E, the
 * release instrument's name. */
static uint16_t release_guard(const uint8_t *names, size_t len, int id, int rel)
{
    const uint8_t *a, *b;
    size_t aLen, bLen;
    uint8_t sep = 0x1e;
    uint16_t crc = 0xffff;
    name_of(names, len, id, &a, &aLen);
    name_of(names, len, rel, &b, &bLen);
    crc = te_crc16(crc, a, aLen);
    crc = te_crc16(crc, &sep, 1);
    return te_crc16(crc, b, bLen);
}

/* Install the whole `IRel` payload (len 0 = none). With `names` (the `INam`
 * payload) an entry whose guard does not match them is left out, as a reader
 * of a file must; without, the host has checked them already. An entry with a
 * reserved bit set ends the read, keeping what came before; a second entry
 * for one instrument is ignored. Notes armed before stay armed. */
void te_set_releases(TaudEngine *e, const uint8_t *s, size_t len, const uint8_t *names, size_t namesLen)
{
    uint8_t seen[1024];
    size_t o;
    memset(e->release, 0, sizeof e->release);
    memset(seen, 0, sizeof seen);
    for (o = 0; s != NULL && o + 12 <= len; o += 12) {
        int id = s[o] | (s[o + 1] << 8);
        int rel = s[o + 2] | (s[o + 3] << 8);
        int flags = s[o + 4] | (s[o + 5] << 8);
        int decay = s[o + 6] | (s[o + 7] << 8);
        int guard = s[o + 8] | (s[o + 9] << 8);
        int reserved = s[o + 10] | (s[o + 11] << 8);
        if ((id & ~0x3ff) != 0 || (rel & ~0x3ff) != 0 || (flags & ~(REL_KEY | REL_LIVE)) != 0 || reserved != 0) break;
        if (seen[id]) continue;
        seen[id] = 1;
        if (rel == 0 || id == 0) continue;
        if (names != NULL && guard != release_guard(names, namesLen, id, rel)) continue;
        e->release[id].inst = (uint16_t)rel;
        e->release[id].flags = (uint16_t)flags;
        e->release[id].decay = (uint16_t)decay;
    }
}

/* Arm voice v — the voice a lane's note was just struck on, at `note` with
 * instrument `instId` (the lane's: a metainstrument's own id) — with that
 * instrument's release, or disarm it. */
void te_release_arm(TaudEngine *e, TaudVoice *v, int instId, double note)
{
    const TaudRelease *r;
    v->relArmed = false;
    if (instId <= 0 || instId > 1023 || !v->active) return;
    r = &e->release[instId];
    if (r->inst == 0) return;
    v->relArmed = true;
    v->relInst = r->inst;
    v->relFlags = r->flags;
    v->relDecay = r->decay;
    v->relVol = v->noteVolume;
    v->relNote = note;
    v->relBase = v->noteVal;
    v->relHeld = 0.0;
}

/* Has the note on v already fallen silent (the LIVE flag's test)? Ended, cut
 * (ramped out, or S $C's volume cut), or faded all the way out. */
static bool note_silent(const TaudVoice *v)
{
    return !v->active || v->rampOutSamples > 0 || v->noteWasCut ||
        ((v->keyOff || v->noteFading) && v->fadeoutVolume <= 0.0);
}

/* The lane voice v sounds for: a foreground voice is its own, a ghost names
 * the lane that spawned it. */
static int lane_of(const TaudEngine *e, const TaudVoice *v)
{
    if (v >= &e->voices[0] && v < &e->voices[TOTAL_VOICES]) return (int)(v - &e->voices[0]);
    return v->sourceChannel;
}

/* The note on v is let go: its release sounds, once — judged (LIVE) on the
 * note as it stands before the event that lets it go, so every caller fires
 * BEFORE it keys off, fades or cuts. Held t seconds, the release starts
 * t × decay ÷ 16 dB below its own level. */
void te_release_fire(TaudEngine *e, TaudVoice *v)
{
    int vi;
    double note, db, gain;
    if (!v->relArmed) return;
    v->relArmed = false;
    if ((v->relFlags & REL_LIVE) != 0 && note_silent(v)) return;
    vi = lane_of(e, v);
    if (vi < 0 || vi >= TOTAL_VOICES) return;
    note = dclamp(v->relNote + (v->noteVal - v->relBase), 0x20, 0xffff);
    db = v->relHeld * v->relDecay / 16.0;
    gain = db > 0.0 ? js_pow(10.0, -db / 20.0) : 1.0;
    /* Only the lane's own note hands the lane's pitch commands on: a ghost's
     * release rings where its note was left. */
    /* `^`'s release velocity, where the key-off gave one, is the release's. */
    te_trigger_release_note(e, v, vi, v->relInst, note, v->relVel >= 0 ? te_ctl_volume(e, v->relVel) : v->relVol, gain,
                            v == &e->voices[vi]);
}

/* The KEY of the note on v leaves its lane while the note may sound on (a New
 * Note Action's hand-off to the background): a KEY release sounds now; any
 * other waits for the note itself to be released. */
void te_release_key(TaudEngine *e, TaudVoice *v)
{
    if (v->relArmed && (v->relFlags & REL_KEY) != 0) te_release_fire(e, v);
}

/* Once a tick: every armed note has been held one tick longer (its key is
 * down, sounding or not); and the polyphony cap a release start put off
 * (te_trigger_release_note runs inside the voice loops) lands. */
void te_release_tick(TaudEngine *e, double tickSec)
{
    int i;
    for (i = 0; i < TOTAL_VOICES; i++) if (e->voices[i].relArmed) e->voices[i].relHeld += tickSec;
    for (i = 0; i < e->bgCount; i++) if (e->bg[i]->relArmed) e->bg[i]->relHeld += tickSec;
    if (e->releaseCapDue) {
        e->releaseCapDue = false;
        te_cap_background_voices(e);
    }
}

/* The release voices following lane vi. */
static bool follows(const TaudVoice *b, int vi)
{
    return b->active && b->relFollow && b->sourceChannel == vi;
}

/* A new row on lane vi: its followers' slides end with the row, as the
 * lane's own do (row.c's per-row reset). */
void te_release_follow_row_start(TaudEngine *e, int vi)
{
    int i;
    for (i = 0; i < e->bgCount; i++) {
        TaudVoice *b = e->bg[i];
        if (!follows(b, vi)) continue;
        b->slideMode = 0;
        b->slideArg = 0;
    }
}

/* The lane's effect slot `op` has just been applied to `lane`: a pitch
 * command reaches its followers with the argument the lane resolved (its
 * memory, after the slot, holds it). */
void te_release_follow_effect(TaudEngine *e, const TaudVoice *lane, int vi, int op)
{
    int i;
    if (op != OP_E && op != OP_F && op != OP_G && op != OP_L && op != OP_Z) return;    /* (Z $D000) */
    for (i = 0; i < e->bgCount; i++) {
        TaudVoice *b = e->bg[i];
        if (!follows(b, vi)) continue;
        if (op == OP_E || op == OP_F) te_apply_effect_row(e, b, vi, op, lane->mem.ef, 0, false);
        else b->tonePortaSpeed = lane->tonePortaSpeed;
    }
}

/* A G or L row with a note on lane vi: its followers glide towards it, each
 * at its own place against the note. */
void te_release_follow_glide(TaudEngine *e, int vi, double note)
{
    int i;
    for (i = 0; i < e->bgCount; i++) {
        TaudVoice *b = e->bg[i];
        if (follows(b, vi)) b->tonePortaTarget = dclamp(note + b->relFollowOffset, 0x20, 0xffff);
    }
}

/* Does a release still follow lane vi? Then the lane's note sounds on through
 * it, its own voice quiet or not. */
bool te_release_following(const TaudEngine *e, int vi)
{
    int i;
    for (i = 0; i < e->bgCount; i++) if (follows(e->bg[i], vi)) return true;
    return false;
}

/* Lane vi strikes a new note: what still rings of the last is left alone. */
void te_release_unfollow(TaudEngine *e, int vi)
{
    int i;
    for (i = 0; i < e->bgCount; i++) {
        if (e->bg[i]->sourceChannel == vi) e->bg[i]->relFollow = false;
    }
}

/* Lanes lo…hi and their ghosts are silenced by something that is not music
 * (a stop, a seek, an audition stopped): their notes will have no release. */
void te_release_disarm_range(TaudEngine *e, int lo, int hi)
{
    int i;
    for (i = lo; i <= hi && i < TOTAL_VOICES; i++) e->voices[i].relArmed = false;
    for (i = 0; i < e->bgCount; i++) {
        if (e->bg[i]->sourceChannel >= lo && e->bg[i]->sourceChannel <= hi) e->bg[i]->relArmed = false;
    }
}
