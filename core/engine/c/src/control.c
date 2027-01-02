/* Lane controllers — the commands ! @ # $ % ^ (note effects §8), and the
 * `IMod` section that says what an instrument makes of them (file format
 * §9.25, engine spec §5.11).
 *
 * A lane holds five controllers, as a MIDI channel holds its own: the
 * modulation wheel (CC 1), the breath controller (CC 2), aftertouch, the foot
 * pedal (CC 4) and the sustain pedal (CC 64), each 0…127 or — until a command
 * sets it — not set. A row's commands act BEFORE its note (te_ctl_row, called
 * by the row pass), so a note is struck under the controllers its own row
 * gives. Only sampled voices answer: a chip, a formant voice and an FM rack
 * pass every one of them by. Every sampled voice of the lane does — its own,
 * its layers', its ghosts' and its releases'.
 *
 * The SUSTAIN pedal needs no section: down (64 and up), it holds every key-off
 * the lane's sampled voices are given until it comes up (te_ctl_hold).
 *
 * What the others do is the instrument's to say. An `IMod` entry holds ITEMS,
 * each over a range of pitches and volumes:
 *
 *   a CONDITION: played as a layer or as a release instrument, the instrument
 *   sounds only while a controller lies in a range — a piano's pedal-down
 *   samples beside its pedal-up ones; with the TRIGGER mark, it sounds when
 *   the controller moves into the range, and never with a note;
 *
 *   a ROUTE: a controller moves the pitch, the vibrato's depth, the volume,
 *   the pan or the filter of the instrument's voices, by an amount, along a
 *   curve. A route adds the difference from where the controller RESTS (the
 *   value the instrument was built at), so an instrument whose lane has set
 *   nothing sounds exactly as it does without the section.
 */

#include <stdlib.h>
#include <string.h>

#include "taud_internal.h"

#define MOD_HEADER 8
#define MOD_ITEM 16
#define MOD_ITEM_VOL8 0x01      /* an item's byte 5: its volumes are whole ones, 0…255 */

/* ── the section ── */

static int rd16(const uint8_t *p) { return p[0] | (p[1] << 8); }

/* The guard: CRC-16/CCITT-FALSE over the instrument's `INam` entry, the
 * `idx`th run of the table between $1E separators (as `INtn`'s, §9.20). */
static uint16_t name_guard(const uint8_t *names, size_t len, int idx)
{
    size_t p = 0, start;
    int n = 0;
    while (n < idx) {
        while (p < len && names[p] != 0x1e) p++;
        if (p >= len) return 0xffff;    /* no entry: the empty name's */
        p++;
        n++;
    }
    start = p;
    while (p < len && names[p] != 0x1e) p++;
    return te_crc16(0xffff, names + start, p - start);
}

void te_mods_free(TaudEngine *e)
{
    free(e->modItems);
    e->modItems = NULL;
    memset(e->instMod, 0, sizeof e->instMod);
}

/* Install the whole `IMod` payload (len 0 = none). With `names` (the `INam`
 * payload) an entry whose guard does not match them is left out. An entry of
 * a version this engine does not know, or with a reserved bit set, ends the
 * read, keeping what came before; a second entry for one instrument is
 * ignored. Notes already struck stay struck; their routes follow the new
 * section from their next tick. */
void te_set_mods(TaudEngine *e, const uint8_t *s, size_t len, const uint8_t *names, size_t namesLen)
{
    uint8_t seen[1024];
    size_t o, total = 0, at = 0;
    te_mods_free(e);
    memset(seen, 0, sizeof seen);
    if (s == NULL || len < MOD_HEADER) return;
    total = len / MOD_ITEM + 1;
    e->modItems = (TaudModItem *)calloc(total, sizeof *e->modItems);
    if (e->modItems == NULL) { e->oom = true; return; }
    for (o = 0; o + MOD_HEADER <= len;) {
        int id = rd16(s + o), guard = rd16(s + o + 2), n = rd16(s + o + 6), k;
        const uint8_t *p = s + o + MOD_HEADER;
        TaudInstMod *m;
        if ((id & ~0x3ff) != 0 || s[o + 4] != 0 || s[o + 5] != 0) break;
        if (o + MOD_HEADER + (size_t)n * MOD_ITEM > len) break;
        o += MOD_HEADER + (size_t)n * MOD_ITEM;
        if (seen[id]) continue;
        seen[id] = 1;
        if (id == 0 || n == 0) continue;
        if (names != NULL && guard != name_guard(names, namesLen, id)) continue;
        m = &e->instMod[id];
        m->items = e->modItems + at;
        for (k = 0; k < n; k++, p += MOD_ITEM) {
            TaudModItem *it = &e->modItems[at];
            it->kind = p[0];
            it->src = p[1] & 0x7f;
            it->trigger = (p[1] & 0x80) != 0;
            it->a = p[2];
            it->b = p[3];
            it->rest = p[4] & 0x7f;
            it->amount = (int16_t)rd16(p + 6);
            it->param = (uint16_t)rd16(p + 8);
            it->noteLo = (uint16_t)rd16(p + 10);
            it->noteHi = (uint16_t)rd16(p + 12);
            it->volLo = p[14];
            it->volHi = p[15];
            it->vLo = it->vHi = 0;
            if ((p[5] & MOD_ITEM_VOL8) != 0) {
                it->vLo = it->volLo & 3;
                it->volLo >>= 2;
                it->vHi = 3 - (it->volHi & 3);
                it->volHi >>= 2;
            }
            /* An item of a kind this engine does not know is passed over; a
             * condition on a source it does not know never holds (mod_value),
             * and a route from one is no route. */
            if (it->kind > MOD_GAIN || (it->kind != MOD_CONDITION && it->src >= CTL_SOURCES)) continue;
            if (it->kind != MOD_CONDITION) m->routes = true;
            else if (it->trigger) m->triggers = true;
            else m->conditions = true;
            m->count++;
            at++;
        }
    }
}

/* ── the lane ── */

static int lane_of(const TaudEngine *e, const TaudVoice *v)
{
    if (v >= &e->voices[0] && v < &e->voices[TOTAL_VOICES]) return (int)(v - &e->voices[0]);
    return v->sourceChannel;
}

/* A sampled voice: what the controllers are for. */
static bool is_sampler(const TaudVoice *v)
{
    return v->opl == NULL && v->psg == NULL && v->formant == NULL && v->fmRig == NULL && !v->fmOperator;
}

/* The value an item reads on lane vi: the controller's, or where it rests
 * while nothing has set it; the release velocity is the let-go note's. */
static int mod_value(const TaudEngine *e, int vi, const TaudModItem *it, int relVel)
{
    int v;
    if (it->src == CTL_RELEASE) return relVel >= 0 ? relVel : it->rest;
    if (it->src > CTL_RELEASE) return -1;
    v = vi >= 0 && vi < TOTAL_VOICES ? e->voices[vi].laneCtl[it->src] : CTL_UNSET;
    return v == CTL_UNSET ? it->rest : v;
}

static bool in_scope(const TaudModItem *it, double note, int vol)
{
    return note >= it->noteLo && note < it->noteHi + 1 &&
        te_vol_in_range(vol, it->volLo, it->vLo, it->volHi, it->vHi);
}

/* Does instrument instId, a layer or a release instrument, sound a note of
 * lane vi at this pitch and volume (0…255)? An instrument with a trigger never
 * sounds with a note. */
bool te_mod_sounds(const TaudEngine *e, int vi, int instId, double note, int vol, int relVel)
{
    const TaudInstMod *m = &e->instMod[instId & 0x3ff];
    int k;
    if (m->triggers) return false;
    if (!m->conditions) return true;
    for (k = 0; k < m->count; k++) {
        const TaudModItem *it = &m->items[k];
        int x;
        if (it->kind != MOD_CONDITION || !in_scope(it, note, vol)) continue;
        x = mod_value(e, vi, it, relVel);
        if (x < it->a || x > it->b) return false;
    }
    return true;
}

/* A velocity, 0…127, as the volume of a cell. */
int te_ctl_volume(const TaudEngine *e, int vel)
{
    return (vel * e->volMax * 2 + 127) / 254;
}

/* The lane's controller `src` has moved from `was` to `now`: every layer of
 * the lane's instrument with a trigger the move went INTO is struck, while the
 * rest of its conditions hold — at the trigger's own pitch (the lane's note
 * where it names none), as loud as the controller's value. */
static void strike_moved(TaudEngine *e, int vi, int src, int was, int now)
{
    const TaudVoice *lane = &e->voices[vi];
    int slot = lane->displayInst != 0 ? lane->displayInst : lane->instrumentId, k, i, j;
    const TaudInst *inst = &e->instruments[slot & 0x3ff];
    if (!inst_is_meta(inst) || inst->meta->type != META_TYPE_LAYERED) return;
    for (k = 0; k < inst->meta->count; k++) {
        const TaudMetaLayer *l = &inst->meta->layers[k];
        const TaudInstMod *m;
        if (l->instIdx < 1 || l->instIdx > 1023) continue;
        m = &e->instMod[l->instIdx];
        if (!m->triggers) continue;
        for (i = 0; i < m->count; i++) {
            const TaudModItem *it = &m->items[i];
            int from = was == CTL_UNSET ? it->rest : was;
            bool holds = true;
            if (it->kind != MOD_CONDITION || !it->trigger || it->src != src) continue;
            if (now < it->a || now > it->b || (from >= it->a && from <= it->b)) continue;
            for (j = 0; j < m->count && holds; j++) {
                const TaudModItem *c = &m->items[j];
                int x;
                if (c->kind != MOD_CONDITION || c->trigger) continue;
                x = mod_value(e, vi, c, -1);
                holds = x >= c->a && x <= c->b;
            }
            if (!holds) continue;
            te_trigger_struck_layer(e, lane, vi, slot, l, it->param != 0 ? it->param : lane->noteVal,
                                    te_ctl_volume(e, now));
            break;      /* once a move, whatever it entered */
        }
    }
}

/* Every sampled voice of lane vi takes the controllers as they now stand. */
static void lane_moved(TaudEngine *e, int vi)
{
    int i;
    if (e->voices[vi].active) { te_mod_update(e, &e->voices[vi]); te_refresh_voice_filter(e, &e->voices[vi]); }
    for (i = 0; i < e->bgCount; i++) {
        TaudVoice *bg = e->bg[i];
        if (!bg->active || bg->sourceChannel != vi || !is_sampler(bg)) continue;
        te_mod_update(e, bg);
        te_refresh_voice_filter(e, bg);
    }
}

/* The pedal is up: every note of lane vi it held is released now — the lane's
 * own first, then its layers and its ghosts. */
static void pedal_up(TaudEngine *e, int vi)
{
    int i, n = e->bgCount;      /* a release these let go starts after them */
    TaudVoice *lane = &e->voices[vi];
    if (lane->pedalHeld) { lane->pedalHeld = false; if (lane->active) te_key_off_now(e, lane, lane->pedalForce); }
    for (i = 0; i < n; i++) {
        TaudVoice *bg = e->bg[i];
        if (!bg->pedalHeld || bg->sourceChannel != vi) continue;
        bg->pedalHeld = false;
        if (bg->active) te_key_off_now(e, bg, bg->pedalForce);
    }
}

/* One slot's command: its values into `want` (−1 = left alone), `^`'s delay
 * and velocity onto the lane. A value over $7F sets nothing. */
static void read_command(TaudVoice *lane, int *want, int op, int arg, int ext, bool hasExt)
{
    int hi = (arg >> 8) & 0xff, lo = arg & 0xff;
    int first = -1, second = -1;
    switch (op) {
    case OP_BANG: first = CTL_MODULATION; second = CTL_AFTERTOUCH; break;
    case OP_AT: first = CTL_MODULATION; second = CTL_BREATH; break;
    case OP_HASH: first = CTL_MODULATION; second = CTL_SUSTAIN; break;
    case OP_DOLLAR: first = CTL_AFTERTOUCH; second = CTL_FOOT; break;
    case OP_PERCENT: first = CTL_BREATH; second = CTL_FOOT; break;
    case OP_CARET:
        if (hi <= 0x7f) lane->keyOffDelay = hi;
        if (lo <= 0x7f) lane->rowRelVel = lo;
        return;
    default: return;
    }
    if (hi <= 0x7f) want[first] = hi;
    if (lo <= 0x7f) want[second] = lo;
    if (hasExt && (op == OP_BANG || op == OP_AT)) {
        if (((ext >> 8) & 0xff) <= 0x7f) want[CTL_FOOT] = (ext >> 8) & 0xff;
        if ((ext & 0xff) <= 0x7f) want[CTL_SUSTAIN] = ext & 0xff;
    }
}

static bool is_control(int op)
{
    return op == OP_BANG || op == OP_AT || op == OP_HASH || op == OP_DOLLAR || op == OP_PERCENT || op == OP_CARET;
}

/* The row's controller commands on lane vi, before its note (row.c). Slot 2
 * is applied after slot 1, so where both set one controller, its is the value
 * that stands. */
void te_ctl_row(TaudEngine *e, int vi, const TaudCell *row)
{
    TaudVoice *lane = &e->voices[vi];
    int want[CTL_SOURCES], s, op1 = row->effect, op2 = e->ts_wideCells ? row->effect2 : 0;
    bool moved = false;
    lane->keyOffDelay = -1;
    lane->rowRelVel = -1;
    if (!is_control(op1) && !is_control(op2)) return;
    for (s = 0; s < CTL_SOURCES; s++) want[s] = -1;
    read_command(lane, want, op1, row->effectArg, row->effectArg2, op2 == OP_COLON);
    read_command(lane, want, op2, row->effectArg2, row->effectArg, op1 == OP_COLON);
    /* All of them stand before any of them acts: a trigger's other conditions
     * read the row's own values. */
    for (s = 0; s < CTL_SOURCES; s++) {
        int was = lane->laneCtl[s];
        if (want[s] < 0 || want[s] == was) { want[s] = -1; continue; }
        lane->laneCtl[s] = (uint8_t)want[s];
        want[s] = was;
        moved = true;
    }
    if (!moved) return;
    if (want[CTL_SUSTAIN] >= 0 && lane->laneCtl[CTL_SUSTAIN] < 64) pedal_up(e, vi);
    lane_moved(e, vi);
    for (s = 0; s < CTL_SOURCES; s++) if (want[s] >= 0) strike_moved(e, vi, s, want[s], lane->laneCtl[s]);
    te_cap_background_voices(e);
}

/* A key-off reaches voice v: does the sustain pedal hold it? A held note's KEY
 * release sounds now (§9.22), the rest of its release when the pedal comes up. */
bool te_ctl_hold(TaudEngine *e, TaudVoice *v, bool force)
{
    int vi = lane_of(e, v), pedal;
    if (vi < 0 || vi >= TOTAL_VOICES) return false;
    /* The key-off's own velocity (`^`), kept until the note is let go. */
    if (v->relVel < 0) v->relVel = e->voices[vi].rowRelVel;
    pedal = e->voices[vi].laneCtl[CTL_SUSTAIN];
    if (pedal == CTL_UNSET || pedal < 64 || !v->active || v->keyOff || !is_sampler(v)) return false;
    if (!v->pedalHeld) {
        v->pedalHeld = true;
        v->pedalForce = force;
        te_release_key(e, v);
    }
    return true;
}

/* ── the routes ── */

/* A controller value through a route's curve, 0…1 (−1…1 bipolar): the
 * SoundFont's modulator curves (2.04 §8.2.4) by their own bits — 0…1 the type
 * (linear, concave, convex, switch), 2 the direction reversed, 3 bipolar. */
static double curve(int bits, int value)
{
    double x = value / 127.0, y;
    if ((bits & 4) != 0) x = 1.0 - x;
    if ((bits & 8) != 0) {
        double s = 2.0 * x - 1.0, u = fabs(s);
        switch (bits & 3) {
        case 1: y = u >= 1.0 ? 1.0 : dmin(1.0, -(40.0 / 96.0) * js_log10(1.0 - u)); break;
        case 2: y = u <= 0.0 ? 0.0 : dmax(0.0, 1.0 + (40.0 / 96.0) * js_log10(u)); break;
        case 3: y = 1.0; break;
        default: y = u; break;
        }
        return s < 0.0 ? -y : y;
    }
    switch (bits & 3) {
    case 1: return x >= 1.0 ? 1.0 : dmin(1.0, -(40.0 / 96.0) * js_log10(1.0 - x));
    case 2: return x <= 0.0 ? 0.0 : dmax(0.0, 1.0 + (40.0 / 96.0) * js_log10(x));
    case 3: return x >= 0.5 ? 1.0 : 0.0;
    default: return x;
    }
}

static void clear_routes(TaudVoice *v)
{
    v->ctlOn = false;
    v->ctlPitch = v->ctlVibrato = v->ctlVibratoHz = v->ctlPan = 0.0;
    v->ctlGain = 1.0;
    v->ctlCutoff = v->ctlResonance = 0;
}

/* What the lane's controllers make of voice v: once a tick, at its trigger,
 * and on a row that moves one. */
void te_mod_update(TaudEngine *e, TaudVoice *v)
{
    const TaudInstMod *m = &e->instMod[v->instrumentId & 0x3ff];
    double pitch = 0, vib = 0, hz = 0, cB = 0, lin = 0, pan = 0, cut = 0, res = 0;
    int vi, k;
    bool fx = te_fx_voice(e, v), routes = m->routes && is_sampler(v);   /* an articulation's own part, for any voice */
    if (!routes && !fx) { if (v->ctlOn) clear_routes(v); return; }
    vi = lane_of(e, v);
    for (k = 0; routes && k < m->count; k++) {
        const TaudModItem *it = &m->items[k];
        int x;
        double d;
        if (it->kind == MOD_CONDITION || !in_scope(it, v->ctlNote, v->ctlVol)) continue;
        if (it->kind == MOD_VIBRATO && it->param != 0) hz = it->param / 256.0;
        x = mod_value(e, vi, it, v->relVel);
        if (x == it->rest) continue;
        d = it->amount * (curve(it->a, x) - curve(it->a, it->rest));
        switch (it->kind) {
        case MOD_PITCH: pitch += d; break;
        case MOD_VIBRATO: vib += d; break;
        case MOD_VOLUME: cB += d; break;
        case MOD_PAN: pan += d; break;
        case MOD_CUTOFF: cut += d; break;
        case MOD_RESONANCE: res += d; break;
        case MOD_GAIN: lin += d; break;
        default: break;
        }
    }
    v->ctlOn = true;
    v->ctlPitch = pitch * 4096.0 / 1200.0;
    v->ctlVibrato = vib * 4096.0 / 1200.0;
    v->ctlVibratoHz = hz;
    v->ctlGain = (cB == 0.0 ? 1.0 : js_pow(10.0, cB / 200.0)) * dmax(0.0, 1.0 + lin / 1000.0);
    v->ctlPan = pan * 255.0 / 1000.0 + v->fxPan;
    v->ctlCutoff = js_round(cut) + v->fxCut;
    v->ctlResonance = js_round(res) + v->fxRes;
}

/* The filter's cutoff and resonance with the routes on them, in the voice's
 * own units (filter.c). A filter that is off is opened from the top: 13500
 * cents, or Impulse Tracker's $FE. */
void te_mod_filter(const TaudVoice *v, int *cut, int *res)
{
    int off = v->filterSfMode ? 0xffff : 255, top = v->filterSfMode ? 13500 : 254, max = off - 1;
    double dCut = v->filterSfMode ? v->ctlCutoff : v->ctlCutoff / 25.0;
    double dRes = v->filterSfMode ? v->ctlResonance : v->ctlResonance * 16.0 / 15.0;
    if (dCut < 0.0 || (dCut > 0.0 && *cut < off)) *cut = iclamp((*cut >= off ? top : *cut) + (int)js_round(dCut), 0, max);
    if (dRes != 0.0) *res = iclamp((*res >= off ? 0 : *res) + (int)js_round(dRes), 0, max);
}
