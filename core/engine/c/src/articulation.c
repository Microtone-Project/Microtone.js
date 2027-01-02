/* Articulations — the commands a … z, and the `PEfc` section that says what each
 * of them is (file format §9.26, engine spec §5.12).
 *
 * An articulation belongs to the NOTE it stands beside: a cell's `a $xxxx` strikes
 * its note through articulation a, and later rows' `a` give it a new argument. The
 * argument's digits, shared out among four CONTROLS, move what the articulation
 * names (pitch, volume, a knob of the player below), along a curve and, if it
 * says so, fading back over time.
 *
 * With a chord or steps, the articulation PLAYS the note: the lane's own voice
 * becomes a silent KEY (voice.fxKey), and what sounds are notes struck against
 * it, each a layer child of the key — so the lane's slides, vibrato, columns,
 * cut, fade and retrigger, and the next note's New Note Action, reach them as
 * they reach a metainstrument's layers. An echo is a ghost of its own.
 *
 * One table of steps says what is struck: the knobs write every cell of it, the
 * dice move what the knobs wrote, and a typed cell is exact. Two clocks deal the
 * rows out — even steps, or a polyrhythm's layers of equal beats — on a LINE
 * each (one, or one a layer). The place in the cycle is a PHASE, whole cycles
 * from the strike, so a change of speed moves no step that has been; it is read
 * at every frame, not every tick (5 against 4 falls between the ticks).
 *
 * core/engine/articulation.js is this file's TWIN: what it lists for the editor is
 * what this plays (test/node/articulation.test.js holds them together).
 */

#include <math.h>
#include <stdlib.h>
#include <string.h>

#include "taud_internal.h"

enum { C_NOTE, C_OCT, C_DEG, C_CENTS, C_VOL, C_PAN, C_GATE, C_LATE, C_CHANCE, C_THROW };
enum { N_REST = -1, N_TIE = -2, N_ALL = -3, N_ORDER = -4, N_OWN = -5 };
enum { O_UP, O_DOWN, O_UPDOWN, O_LISTED, O_RANDOM, O_ALL, O_HELD, ORDERS };
enum { F_CHORD = 1, F_STEPS = 2, F_POLY = 4, F_LOOP = 8, F_TICKS = 16, F_KEEP = 32, F_DICE = 64, F_WANDER = 128,
       F_AGAIN = 256, F_ECHO = 512, F_PINGPONG = 1024 };
enum { U_ROWS, U_TICKS, U_MS };
enum { T_NONE = 0, T_PITCH = 1, T_VOLUME, T_PAN, T_CUTOFF, T_RESONANCE,
       T_DEGREES = 8, T_OCTAVE, T_INVERSION, T_STRUM,
       T_ORDER = 16, T_OCTAVES, T_SPEED, T_GATE, T_SWING, T_BEND, T_VOLDEPTH, T_PANWIDTH,
       T_DICE = 24, T_CHANCE,
       T_THROW = 28, T_REPEATS, T_FALL, T_ECHOPITCH };

#define FX_VERSION 1
#define FX_HEAD 8                       /* an entry's header */
#define FX_DEFS 26
#define FX_LAYERS 6
#define FX_NOTES 6
#define FX_BEATS 32
#define FX_STEPS 64
#define FX_LIST 48
#define FX_ACTS 4
#define FX_AHEAD 5
#define FX_PENDING 4096
#define FX_LOG 256
#define FX_EPS 1e-9
#define FX_OPEN 1e300
#define ANCHOR 20480.0

typedef struct { bool on, degrees; int oct, vol; double value; } FxNote;
typedef struct { int scope, degree, n; double pitch; FxNote note[FX_NOTES]; } FxChord;
typedef struct {
    bool on;
    int beats, hits, turn, plays, oct, vol, pan, late, drift;
    double swing;
    uint32_t marked, marks;
} FxLayer;
typedef struct { int mask, note, oct, deg, cents, vol, pan, gate, late, chance, thrown; } FxCell;
/* A control: what it moves, the digits (0…1) it runs between, from what to what,
 * and the ticks it holds and takes to wear off (0: never). */
typedef struct { int target, f, df; double g, start, end, from, to, dg, hold, over; } FxMod;

typedef struct {
    bool used;
    int flags, alloc, inverse, order, octaves, len, gate, bend, volShape, volDepth, panShape, panWidth, strum, chance;
    int unit[2], num[2], den[2];        /* the even clock's step, the polyrhythm's cycle */
    double swing;
    int thrown, repeats, fall, echoUnit, echoNum, echoDen, echoPitch;
    uint32_t seed;
    int by[8];
    FxMod mod[4];
    double period;
    int nDegrees, nChords, nLayers, nCells;
    double *degree;
    FxChord *chord;
    FxLayer layer[FX_LAYERS];
    FxCell *cell;
    int16_t even[FX_STEPS], poly[FX_LAYERS][FX_BEATS];  /* where a cell is typed, or -1 */
    int lastTyped;                      /* the even table's last typed row, plus one */
} FxDef;

/* A command in force on a note: its articulation, the controls' values 0…1, and the
 * ticks since it was given. */
typedef struct { int def; double v[4], age; } FxAct;

typedef struct { int hit, loop; double at; } FxAhead;
typedef struct {
    int nHits, nextHit, nextLoop, nAhead;
    FxAhead ahead[FX_AHEAD];            /* the coming rows, for one may be later than the next */
    uint32_t serial;                    /* the note it holds, 0 for none */
    double endAt, gate;
    bool struck;                        /* …struck on this very tick (F_TICKS) */
} FxLine;

/* A row of the cycle: its line, its beat there, its place in the shared order. */
typedef struct { int line, i, shared, own, n; } FxHit;

typedef struct {
    int rowDef[2], rowArg[2];           /* the row's commands, till its note is dealt with */
    FxAct act[FX_ACTS];
    int nAct;
    double pitch, gain, pan, cut, res;  /* what the controls make of the whole note, this tick */
    bool on, fresh, drain, bare;
    int def;
    uint32_t key, keys;                 /* this key's number on its lane, for the dice, and the next's */
    int noteSerial;
    double note;                        /* the key as struck; `from`: where its chord stands */
    double from;
    double seedPan, seedElevation;
    double pos, rate;                   /* the phase at the tick's start, and a tick's worth of it */
    int nOff, listed[FX_NOTES], offVol[FX_NOTES];
    double off[FX_NOTES];
    int nLines, nRows;
    FxLine line[FX_LAYERS];
    FxHit hit[FX_LAYERS * FX_BEATS];
    int16_t lineHit[FX_LAYERS][FX_STEPS];
} FxPlay;

typedef struct { int note, oct, deg; double cents, vol, pan, gate, late, chance, thrown; bool out; } FxRow;

enum { P_STRUM, P_ECHO, P_END };
typedef struct {
    int kind, vi, line, inst;
    uint32_t serial;
    double at, note, frac, pan, dur;
} FxPend;

typedef struct { double at; int vi, kind, line, row, loop; double note, vol, pan; } FxLogged;

struct TaudFx {
    FxDef def[FX_DEFS];
    FxPlay play[TOTAL_VOICES];
    FxPend *pend;
    int nPend, pendCap;
    double clock;                       /* ticks begun */
    uint32_t serial;
    double due;                         /* the next event, as a part of this tick; 2: none in it */
    FxLogged log[FX_LOG];
    uint32_t nLog;
};

/* ── numbers ── */

static double js_mod(double a, double n) { return a - floor(a / n) * n; }
static int imod(int a, int n) { int r = a % n; return r < 0 ? r + n : r; }

/* A throw, 0…1: a function of its place, so that a phrase thrown can be heard
 * again, shown, and written in. */
static double fx_rnd(uint32_t seed, uint32_t turn, uint32_t row, uint32_t col)
{
    const uint32_t x[4] = { seed, turn, row, col };
    uint32_t h = 0x9e3779b9u;
    int i;
    for (i = 0; i < 4; i++) {
        h = (h ^ x[i]) * 0x85ebca6bu;
        h ^= h >> 13;
        h *= 0xc2b2ae35u;
        h ^= h >> 16;
    }
    return h / 4294967296.0;
}

/* A wandering value, -1…1: a new aim every fourth step, and the steps between
 * on the way there. */
static double fx_wander(uint32_t seed, uint32_t n, uint32_t col)
{
    double a = fx_rnd(seed, n >> 2, 0xffff, col) * 2.0 - 1.0, b = fx_rnd(seed, (n >> 2) + 1, 0xffff, col) * 2.0 - 1.0;
    return a + (b - a) * ((n & 3) / 4.0);
}

static double fx_curve(int f, double x, double g)
{
    double s;
    x = dclamp(x, 0.0, 1.0);
    switch (f) {
    case 1: return g == 1.0 || g <= 0.0 ? x : (js_pow(g, x) - 1.0) / (g - 1.0);
    case 2: return js_pow(x, g);
    case 3: s = js_sin(0.5 * 3.141592653589793 * x); return js_pow(s * s, g);
    default: return x;
    }
}

/* The phrase's own speeding up (below 0) or slowing down, 0…1 to 0…1. */
static double fx_bend(double bend, double x)
{
    if (fabs(bend) < 1.0) return x;
    return (js_exp((bend / 40.0) * x) - 1.0) / (js_exp(bend / 40.0) - 1.0);
}

/* ── the scale an articulation was written in ── */

static int fx_degree_of(const FxDef *d, double note)
{
    double rel = note - ANCHOR, best = 1e300, in;
    int period = (int)floor(rel / d->period), index = 0, i;
    in = rel - period * d->period;
    for (i = 0; i < d->nDegrees; i++) {
        double x = fabs(d->degree[i] - in);
        if (x < best) { best = x; index = i; }
    }
    if (d->period - in < best) { index = 0; period++; }
    return period * d->nDegrees + index;
}

static double fx_degree_note(const FxDef *d, int n)
{
    int k = (int)floor((double)n / d->nDegrees);
    return ANCHOR + k * d->period + d->degree[n - k * d->nDegrees];
}

/* `n` degrees on, whatever the note is out of tune by staying with it. */
static double fx_shift(const FxDef *d, double note, int n)
{
    int at;
    if (n == 0) return note;
    if (d->nDegrees == 0) return note + n / 16.0;
    at = fx_degree_of(d, note);
    return note + fx_degree_note(d, at + n) - fx_degree_note(d, at);
}

static double fx_snap(const FxDef *d, double note)
{
    return d->nDegrees == 0 ? note : fx_degree_note(d, fx_degree_of(d, note));
}

/* ── the section ── */

static int rd16(const uint8_t *p) { return p[0] | (p[1] << 8); }
static int rds16(const uint8_t *p) { return (int16_t)rd16(p); }
static uint32_t rd32(const uint8_t *p) { return (uint32_t)rd16(p) | ((uint32_t)rd16(p + 2) << 16); }
static double rdfix(const uint8_t *p) { return (int32_t)rd32(p) / 65536.0; }

/* A table's Note, as stored: 0…$EF a note of the chord. */
static int note_code(int b)
{
    switch (b) {
    case 0xff: return N_ALL;
    case 0xfe: return N_TIE;
    case 0xfd: return N_REST;
    case 0xfc: return N_ORDER;
    case 0xfb: return N_OWN;
    default: return b;
    }
}

static void def_free(FxDef *d)
{
    free(d->degree);
    free(d->chord);
    free(d->cell);
    memset(d, 0, sizeof *d);
}

/* ── the blocks of an entry ──
 *
 * Each is given its payload, `n` bytes whole and no shorter than BLOCK[].least,
 * the four common bytes included. False: something in it this engine does not
 * know, or a size that is not what its counts say. */

static bool read_name(FxDef *d, const uint8_t *s, size_t n) { (void)d; (void)s; (void)n; return true; }

static bool read_scale(FxDef *d, const uint8_t *s, size_t n)
{
    int i;
    d->nDegrees = rd16(s + 8);
    if (rd32(s + 4) != 0) d->period = rd32(s + 4) / 16.0;
    if (rd16(s + 10) != 0 || n != 12 + 4 * (size_t)d->nDegrees) return false;
    d->degree = (double *)malloc(sizeof(double) * (size_t)(d->nDegrees + 1));
    if (d->degree == NULL) return false;
    for (i = 0; i < d->nDegrees; i++) d->degree[i] = rd32(s + 12 + 4 * i) / 16.0;
    return true;
}

static bool read_args(FxDef *d, const uint8_t *s, size_t n)
{
    int i;
    d->alloc = s[4];
    if (s[4] > 4 || s[5] > 4 || rd16(s + 6) != 0 || n != 8 + 40 * (size_t)s[5]) return false;
    for (i = 0; i < s[5]; i++) {
        const uint8_t *p = s + 8 + 40 * i;
        FxMod *m = &d->mod[i];
        if ((p[4] & ~1) != 0 || p[5] > 3 || p[6] > 3 || p[7] != 0) return false;
        m->target = (int)rd32(p);       /* …and which one of its kind, above */
        d->inverse |= p[4] << i;
        m->f = p[5];
        m->df = p[6];
        m->g = rd32(p + 8) / 65536.0;
        m->start = rdfix(p + 12); m->end = rdfix(p + 16); m->from = rdfix(p + 20); m->to = rdfix(p + 24);
        m->dg = rd32(p + 28) / 65536.0;
        m->hold = rd32(p + 32) / 65536.0; m->over = rd32(p + 36) / 65536.0;
    }
    return true;
}

static bool read_chord(FxDef *d, const uint8_t *s, size_t n)
{
    size_t o = 8;
    int i, k;
    d->strum = s[4];
    if (rd16(s + 6) != 0) return false;
    d->chord = (FxChord *)calloc((size_t)s[5] + 1, sizeof *d->chord);
    if (d->chord == NULL) return false;
    d->nChords = s[5];
    for (i = 0; i < d->nChords; i++) {
        FxChord *c = &d->chord[i];
        if (o + 8 > n || s[o] > 2 || s[o + 1] > FX_NOTES) return false;
        c->scope = s[o];
        c->n = s[o + 1];
        c->degree = rd16(s + o + 2);
        c->pitch = rd32(s + o + 4) / 16.0;
        o += 8;
        if (o + 12 * (size_t)c->n > n) return false;
        for (k = 0; k < c->n; k++, o += 12) {
            FxNote *t = &c->note[k];
            if ((s[o] & ~3) != 0 || s[o + 1] > 3) return false;
            t->on = (s[o] & 1) != 0;
            t->degrees = (s[o] & 2) != 0;
            t->oct = (int8_t)s[o + 2];
            t->vol = s[o + 3];
            t->value = t->degrees ? (int32_t)rd32(s + o + 4) : (int32_t)rd32(s + o + 4) / 16.0;
        }
    }
    return o == n;
}

/* `count` typed rows: the even steps' (layers 0), or the beats of `layers`. */
static bool read_rows(FxDef *d, const uint8_t *s, int count, int layers)
{
    FxCell *cell = (FxCell *)realloc(d->cell, sizeof *cell * (size_t)(d->nCells + count + 1));
    int i;
    if (cell == NULL) return false;
    d->cell = cell;
    for (i = 0; i < count; i++, s += 16) {
        FxCell *c = &d->cell[d->nCells];
        int16_t *at;
        c->mask = rd16(s + 2);
        if (s[0] >= imax(layers, 1) || s[1] >= (layers > 0 ? FX_BEATS : FX_STEPS) || (c->mask >> 10) != 0 || s[15] != 0) return false;
        if ((c->mask >> C_NOTE & 1) != 0 && s[4] >= 0xf0 && s[4] < 0xfd) return false;
        c->note = note_code(s[4]);
        c->oct = (int8_t)s[5];
        c->deg = (int8_t)s[6];
        c->vol = s[7];
        c->pan = s[8];
        c->gate = iclamp(s[9], 1, 100);
        c->late = (int8_t)s[10];
        c->chance = imin(s[11], 100);
        c->cents = rds16(s + 12);
        c->thrown = imin(s[14], 100);
        at = layers > 0 ? &d->poly[s[0]][s[1]] : &d->even[s[1]];
        if (layers == 0 && c->mask != 0) d->lastTyped = imax(d->lastTyped, s[1] + 1);
        if (*at < 0 && c->mask != 0) *at = (int16_t)d->nCells;
        d->nCells++;
    }
    return true;
}

static bool read_steps(FxDef *d, const uint8_t *s, size_t n)
{
    if (s[4] >= ORDERS || s[14] > U_MS || s[16] > 3 || s[18] > 3 || rd16(s + 22) != 0 || n != 24 + 16 * (size_t)rd16(s + 20)) return false;
    d->order = s[4];
    d->octaves = iclamp(s[5], 1, 4);
    d->len = imin(s[6], FX_STEPS);
    d->gate = iclamp(s[7], 1, 100);
    d->swing = rd16(s + 8) / 65536.0;
    d->num[0] = imax(rd16(s + 10), 1);
    d->den[0] = imax(rd16(s + 12), 1);
    d->unit[0] = s[14];
    d->bend = iclamp((int8_t)s[15], -100, 100);
    d->volShape = s[16];
    d->volDepth = imin(s[17], 100);
    d->panShape = s[18];
    d->panWidth = imin(s[19], 100);
    return read_rows(d, s + 24, rd16(s + 20), 0);
}

static bool read_poly(FxDef *d, const uint8_t *s, size_t n)
{
    int i;
    if (s[4] > U_MS || s[5] > FX_LAYERS || n != 12 + 20 * (size_t)s[5] + 16 * (size_t)rd16(s + 10)) return false;
    d->unit[1] = s[4];
    d->nLayers = s[5];
    d->num[1] = imax(rd16(s + 6), 1);
    d->den[1] = imax(rd16(s + 8), 1);
    for (i = 0; i < d->nLayers; i++) {
        const uint8_t *p = s + 12 + 20 * i;
        FxLayer *l = &d->layer[i];
        if ((p[0] & ~1) != 0 || (p[4] >= 0xf0 && p[4] < 0xfb)) return false;
        l->on = p[0] != 0;
        l->beats = iclamp(p[1], 1, FX_BEATS);
        l->hits = iclamp(p[2], 0, l->beats);
        l->turn = p[3];
        l->plays = note_code(p[4]);
        l->oct = (int8_t)p[5];
        l->vol = p[6];
        l->pan = p[7];
        l->swing = rd16(p + 8) / 65536.0;
        l->late = (int8_t)p[10];
        l->drift = (int8_t)p[11];
        l->marked = rd32(p + 12);
        l->marks = rd32(p + 16);
    }
    return read_rows(d, s + 12 + 20 * d->nLayers, rd16(s + 10), FX_LAYERS);
}

static bool read_dice(FxDef *d, const uint8_t *s, size_t n)
{
    int i;
    if (n != 28 || s[5] != 0 || rd16(s + 6) != 0) return false;
    d->chance = imin(s[4], 100);
    d->seed = rd32(s + 8);
    for (i = 0; i < 8; i++) d->by[i] = rd16(s + 12 + 2 * i);
    return true;
}

static bool read_echo(FxDef *d, const uint8_t *s, size_t n)
{
    if (n != 16 || s[7] > U_MS || rd16(s + 14) != 0) return false;
    d->thrown = imin(s[4], 100);
    d->repeats = imin(s[5], 32);
    d->fall = imin(s[6], 100);
    d->echoUnit = s[7];
    d->echoNum = imax(rd16(s + 8), 1);
    d->echoDen = imax(rd16(s + 10), 1);
    d->echoPitch = rds16(s + 12);
    return true;
}

/* The blocks this engine knows, all of version 0: what each of its flags is
 * here (0: reserved), and its least size. */
enum { FX_BLOCKS = 8, FX_FLAGS = 3 };
static const struct { char name[5]; int flag[FX_FLAGS]; size_t least; bool (*read)(FxDef *, const uint8_t *, size_t); } BLOCK[FX_BLOCKS] = {
    { "name", { 0, 0, 0 }, 4, read_name },
    { "scal", { 0, 0, 0 }, 12, read_scale },
    { "args", { 0, 0, 0 }, 8, read_args },
    { "chrd", { F_CHORD, F_KEEP, 0 }, 8, read_chord },
    { "step", { F_STEPS, F_LOOP, F_TICKS }, 24, read_steps },
    { "poly", { F_POLY, 0, 0 }, 12, read_poly },
    { "dice", { F_DICE, F_WANDER, F_AGAIN }, 28, read_dice },
    { "echo", { F_ECHO, F_PINGPONG, 0 }, 16, read_echo },
};

/* One entry, `len` bytes whole. False leaves `d` empty: its letter then plays
 * as one without an articulation. A block that is not there is one switched off. */
static bool def_read(FxDef *d, const uint8_t *s, size_t len)
{
    size_t o, n;
    int i, k, seen = 0;
    memset(d, 0, sizeof *d);
    if (len < FX_HEAD || s[4] != FX_VERSION || s[6] != 0 || s[7] != 0) return false;
    d->octaves = d->num[0] = d->num[1] = d->den[0] = d->den[1] = d->echoNum = d->echoDen = 1;
    d->gate = d->chance = 100;
    d->seed = 1;                        /* the shuffled order draws on it, dice or none */
    d->swing = 0.5;
    d->period = 4096.0;
    memset(d->even, -1, sizeof d->even);
    memset(d->poly, -1, sizeof d->poly);
    for (o = FX_HEAD; o < len; o += 8 + n) {
        const uint8_t *b = s + o + 8;
        if (len - o < 12) goto bad;
        n = rd32(s + o + 4);
        if (n < 4 || n > len - o - 8) goto bad;
        for (i = 0; i < FX_BLOCKS && memcmp(BLOCK[i].name, s + o, 4) != 0; i++) ;
        if (i < FX_BLOCKS && (seen >> i & 1) != 0) goto bad;    /* two of one name */
        if (i < FX_BLOCKS) seen |= 1 << i;
        if (i == FX_BLOCKS || b[0] != 0) {      /* not known: may it be passed over? */
            if ((b[1] & 1) != 0) goto bad;
            continue;
        }
        if ((b[1] & ~1) != 0 || n < BLOCK[i].least) goto bad;
        for (k = 0; k < 16; k++) if ((rd16(b + 2) >> k & 1) != 0) {
            if (k >= FX_FLAGS || BLOCK[i].flag[k] == 0) goto bad;
            d->flags |= BLOCK[i].flag[k];
        }
        if (!BLOCK[i].read(d, b, n)) goto bad;
    }
    d->used = true;
    return true;
bad:
    def_free(d);
    return false;
}

/* Has letter `k` (0…25) an articulation? For a test. */
bool te_fx_used(const TaudEngine *e, int k) { return e->fx != NULL && k >= 0 && k < FX_DEFS && e->fx->def[k].used; }

static void play_stop(FxPlay *p) { p->on = false; p->drain = false; p->nAct = 0; }

void te_articulations_free(TaudEngine *e)
{
    int i;
    if (e->fx == NULL) return;
    for (i = 0; i < FX_DEFS; i++) def_free(&e->fx->def[i]);
    free(e->fx->pend);
    free(e->fx);
    e->fx = NULL;
}

static void build(TaudEngine *e, FxPlay *p, bool restart, bool edited);

/* Install the whole `PEfc` payload (len 0 = none). An entry with anything in it
 * this engine must know and does not is passed over by its size; a second one
 * for a letter is ignored. A note an articulation is playing goes on, under what its
 * letter means now: it is how one is edited while it sounds. */
void te_set_articulations(TaudEngine *e, const uint8_t *s, size_t len)
{
    TaudFx *fx = e->fx;
    size_t o;
    int i, n = 0;
    if ((s == NULL || len < 8) && fx == NULL) return;
    if (fx == NULL) {
        fx = e->fx = (TaudFx *)calloc(1, sizeof *fx);
        if (fx == NULL) { e->oom = true; return; }
        fx->due = 2.0;
    }
    for (i = 0; i < FX_DEFS; i++) def_free(&fx->def[i]);
    for (o = 0; s != NULL && o + 8 <= len;) {
        size_t size = rd32(s + o);
        int sym = s[o + 5] - 'a';
        if (size < 8 || size > len - o) break;
        if (sym >= 0 && sym < FX_DEFS && !fx->def[sym].used && def_read(&fx->def[sym], s + o, size)) n++;
        o += size;
    }
    for (i = 0; i < TOTAL_VOICES; i++) {
        FxPlay *p = &fx->play[i];
        int k, m = 0;
        for (k = 0; k < p->nAct; k++) if (fx->def[p->act[k].def].used) p->act[m++] = p->act[k];
        p->nAct = m;
        if (!p->on) continue;
        if (fx->def[p->def].used && (fx->def[p->def].flags & (F_CHORD | F_STEPS)) != 0) build(e, p, false, true);
        else { p->on = false; p->drain = true; te_fx_let_go(e, i, -1); }
    }
    if (n == 0) {
        for (i = 0; i < TOTAL_VOICES; i++) if (e->voices[i].fxKey) return;  /* a key to see out */
        if (fx->nPend == 0) te_articulations_free(e);
    }
}

/* ── the controls ── */

/* An argument's digits, shared out: $AAAA, $AAAB, $AABB, $AABC or $ABCD. */
static void fx_digits(const FxDef *d, int arg, double v[4])
{
    static const uint8_t width[5][4] = { { 4, 0, 0, 0 }, { 3, 1, 0, 0 }, { 2, 2, 0, 0 }, { 2, 1, 1, 0 }, { 1, 1, 1, 1 } };
    int i, left = 16;
    for (i = 0; i < 4; i++) {
        int bits = 4 * width[d->alloc][i], max = (1 << bits) - 1;
        left -= bits;
        v[i] = bits == 0 ? 0.0 : ((arg >> left) & max) / (double)max;
        if (bits != 0 && (d->inverse >> i & 1) != 0) v[i] = 1.0 - v[i];
    }
}

/* `base` as the controls of `d` that name `target` leave it: along the curve to
 * its own value, and back towards `base` as the decay runs. */
static double fx_moved(const FxDef *d, const FxAct *act, int target, double base)
{
    static const uint8_t controls[5] = { 1, 2, 2, 3, 4 };
    double was = base;
    int i;
    if (act == NULL) return base;
    for (i = 0; i < controls[d->alloc]; i++) {
        const FxMod *m = &d->mod[i];
        double x, to, gone;
        if (m->target != target) continue;
        x = m->end != m->start ? (act->v[i] - m->start) / (m->end - m->start) : act->v[i] >= m->start ? 1.0 : 0.0;
        to = m->from + (m->to - m->from) * fx_curve(m->f, x, m->g);
        gone = m->over > 0.0 ? fx_curve(m->df, (dmax(0.0, act->age) - m->hold) / m->over, m->dg) : 0.0;
        base = was + (to - was) * (1.0 - gone);
    }
    return base;
}

static const FxAct *act_of(const FxPlay *p, int def)
{
    int i;
    for (i = 0; i < p->nAct; i++) if (p->act[i].def == def) return &p->act[i];
    return NULL;
}

/* A knob of the note's player, moved. */
static double knob(const TaudFx *fx, const FxPlay *p, int target, double base)
{
    return fx_moved(&fx->def[p->def], act_of(p, p->def), target, base);
}
static int knob_int(const TaudFx *fx, const FxPlay *p, int target, int base, int lo, int hi)
{
    return iclamp((int)js_round(knob(fx, p, target, base)), lo, hi);
}

/* What the commands in force make of the whole note, once a tick. */
static void move_note(const TaudFx *fx, FxPlay *p)
{
    int i;
    p->pitch = p->pan = p->cut = p->res = 0.0;
    p->gain = 1.0;
    for (i = 0; i < p->nAct; i++) {
        const FxDef *d = &fx->def[p->act[i].def];
        p->pitch += fx_moved(d, &p->act[i], T_PITCH, 0.0) * 4096.0 / 1200.0;
        p->gain *= dmax(0.0, fx_moved(d, &p->act[i], T_VOLUME, 100.0)) / 100.0;
        p->pan += fx_moved(d, &p->act[i], T_PAN, 0.0);
        p->cut += fx_moved(d, &p->act[i], T_CUTOFF, 0.0);
        p->res += fx_moved(d, &p->act[i], T_RESONANCE, 0.0);
    }
}

double te_fx_pitch(const TaudEngine *e, int vi) { return e->fx->play[vi].nAct > 0 ? e->fx->play[vi].pitch : 0.0; }
double te_fx_gain(const TaudEngine *e, int vi) { return e->fx->play[vi].nAct > 0 ? e->fx->play[vi].gain : 1.0; }

/* The filter and the pan of voice v, where it is part of lane vi's note; any
 * other keeps what its note left it. True when there is something of either. */
bool te_fx_voice(const TaudEngine *e, TaudVoice *v)
{
    if (e->fx != NULL && !v->fmOperator) {
        const FxPlay *p = NULL;
        if (v >= &e->voices[0] && v < &e->voices[TOTAL_VOICES]) p = &e->fx->play[v - &e->voices[0]];
        else if (v->isLayerChild && v->sourceChannel >= 0 && v->sourceChannel < TOTAL_VOICES) p = &e->fx->play[v->sourceChannel];
        if (p != NULL) {
            bool any = p->nAct > 0;
            v->fxPan = any ? p->pan : 0.0;
            v->fxCut = any ? (int)js_round(p->cut) : 0;
            v->fxRes = any ? (int)js_round(p->res) : 0;
        }
    }
    return v->fxPan != 0.0 || v->fxCut != 0 || v->fxRes != 0;
}

/* ── the phrase ── */

static const FxChord *chord_for(const FxDef *d, double key)
{
    const FxChord *every = NULL, *degree = NULL;
    int i, at = d->nDegrees > 0 ? imod(fx_degree_of(d, key), d->nDegrees) : -1;
    for (i = 0; i < d->nChords; i++) {
        const FxChord *c = &d->chord[i];
        if (c->scope == 2 && fabs(c->pitch - key) < 0.5) return c;
        if (c->scope == 1 && c->degree == at && degree == NULL) degree = c;
        if (c->scope == 0 && every == NULL) every = c;
    }
    return degree != NULL ? degree : every;
}

/* The chord on the key: its notes' places against it, low to high, and the
 * order they were written in. */
static void members(const TaudFx *fx, FxPlay *p)
{
    const FxDef *d = &fx->def[p->def];
    const FxChord *c = (d->flags & F_CHORD) != 0 ? chord_for(d, p->from) : NULL;
    int from[FX_NOTES], n = 0, i, k, inv;
    if (c != NULL) for (i = 0; i < c->n; i++) {
        const FxNote *t = &c->note[i];
        double u;
        if (!t->on) continue;
        u = t->degrees ? fx_shift(d, p->from, (int)t->value) - p->from : t->value;
        u += t->oct * 4096.0;
        if ((d->flags & F_KEEP) != 0) u = fx_snap(d, p->from + u) - fx_snap(d, p->from);
        for (k = n; k > 0 && p->off[k - 1] > u; k--) {
            p->off[k] = p->off[k - 1]; p->offVol[k] = p->offVol[k - 1]; from[k] = from[k - 1];
        }
        p->off[k] = u; p->offVol[k] = t->vol; from[k] = n++;
    }
    if (n == 0) { p->off[0] = 0.0; p->offVol[0] = 255; from[0] = 0; n = 1; }
    for (i = 0; i < n; i++) p->listed[from[i]] = i;
    p->nOff = n;
    /* An inversion lifts the lowest notes an octave each. */
    inv = knob_int(fx, p, T_INVERSION, 0, 0, FX_NOTES);
    for (; inv > 0; inv--) {
        double u = p->off[0] + 4096.0;
        int v = p->offVol[0], was = 0;
        for (k = 0; k + 1 < n && p->off[k + 1] <= u; k++) { p->off[k] = p->off[k + 1]; p->offVol[k] = p->offVol[k + 1]; }
        p->off[k] = u; p->offVol[k] = v;
        for (i = 0; i < n; i++) {
            int at = p->listed[i];
            p->listed[i] = at == was ? k : at <= k ? at - 1 : at;
        }
    }
}

/* What the Order and Octaves knobs say: a chord note and an octave a step. */
static int order_list(const TaudFx *fx, const FxPlay *p, uint32_t turn, int8_t out[FX_LIST][2])
{
    const FxDef *d = &fx->def[p->def];
    int order = knob_int(fx, p, T_ORDER, d->order, 0, ORDERS - 1), octaves = knob_int(fx, p, T_OCTAVES, d->octaves, 1, 4);
    int n = p->nOff, total = n * octaves, i, count = 0;
    if (order == O_ALL || order == O_HELD) {
        int len = order == O_ALL ? octaves : 8;
        for (i = 0; i < len; i++) { out[i][0] = N_ALL; out[i][1] = (int8_t)(order == O_ALL ? i : 0); }
        return len;
    }
    for (i = 0; i < total; i++, count++) {
        int k = order == O_DOWN ? total - 1 - i : i;
        out[i][0] = (int8_t)(order == O_LISTED ? p->listed[k % n] : k % n);
        out[i][1] = (int8_t)(k / n);
    }
    if (order == O_UPDOWN) for (i = total - 2; i > 0; i--, count++) { out[count][0] = out[i][0]; out[count][1] = out[i][1]; }
    if (order == O_RANDOM) for (i = total - 1; i > 0; i--) {
        int j = (int)floor(fx_rnd(d->seed, turn, (uint32_t)i, 16) * (i + 1)), c;
        for (c = 0; c < 2; c++) { int8_t t = out[i][c]; out[i][c] = out[j][c]; out[j][c] = t; }
    }
    return count;
}

/* Is beat i of a layer struck: as it was marked, else `hits` spread over the
 * beats as evenly as they go, turned round. */
static bool beat_struck(const FxLayer *l, int i)
{
    if ((l->marked >> i & 1) != 0) return (l->marks >> i & 1) != 0;
    return imod((i - l->turn) * l->hits, l->beats) < l->hits;
}

/* A cycle's whole length in ticks, at the speed of the moment. */
static double cycle_ticks(const TaudEngine *e, const FxPlay *p)
{
    const FxDef *d = &e->fx->def[p->def];
    int poly = (d->flags & F_POLY) != 0 ? 1 : 0;
    double t = d->num[poly] / (double)d->den[poly], speed = knob(e->fx, p, T_SPEED, 100.0) / 100.0;
    if (poly == 0) t *= p->nRows;
    if (d->unit[poly] == U_ROWS) t *= e->tickRate + e->finePatternDelayExtra;
    else if (d->unit[poly] == U_MS) t = t / 1000.0 / (2.5 / TE_TICK_BPM(e));
    /* No faster than four strikes a tick a line. */
    return dmax(t / dclamp(speed, 0.01, 100.0), 0.25 * imax(p->nRows, 1));
}

static double row_beat(const TaudFx *fx, const FxPlay *p, const FxHit *h, double *ms);
static void row_of(const TaudFx *fx, const FxPlay *p, const FxHit *h, int loop, FxRow *r);

/* When row `n` of line i comes on its `loop`th time round, as a phase. A
 * drifting layer's cycle is that much longer. */
static double row_at(const TaudFx *fx, const FxPlay *p, int i, int n, int loop)
{
    const FxDef *d = &fx->def[p->def];
    const FxHit *h = &p->hit[p->lineHit[i][n]];
    double drift = (d->flags & F_POLY) != 0 ? d->layer[i].drift / 100.0 / d->layer[i].beats : 0.0, ms, beat;
    FxRow r;
    if ((d->flags & F_STEPS) == 0) return 0.0;
    row_of(fx, p, h, loop, &r);
    beat = row_beat(fx, p, h, &ms);
    return dmax(0.0, loop * (1.0 + drift) + beat + ms * r.late / 100.0);
}

/* The first row of line i still to come at phase `at`. */
static void seek(const TaudFx *fx, FxPlay *p, int i, double at, bool restart)
{
    const FxDef *d = &fx->def[p->def];
    FxLine *l = &p->line[i];
    double drift = (d->flags & F_POLY) != 0 ? d->layer[i].drift / 100.0 / d->layer[i].beats : 0.0;
    int guard;
    l->nAhead = l->nextHit = l->nextLoop = 0;
    if (restart || l->nHits == 0) return;
    l->nextLoop = (int)dmax(0.0, floor(at / (1.0 + drift)) - 1.0);
    for (guard = 0; guard < 4 * l->nHits && row_at(fx, p, i, l->nextHit, l->nextLoop) <= at + FX_EPS; guard++) {
        if (++l->nextHit == l->nHits) { l->nextHit = 0; l->nextLoop++; }
    }
}

/* Lay the cycle out: the chord, the rows, whose line each is on. `restart`: from
 * its beginning; else it goes on from the place it had — `edited`: laid out
 * anew, and the rows still to come looked for again. */
static void build(TaudEngine *e, FxPlay *p, bool restart, bool edited)
{
    const TaudFx *fx = e->fx;
    const FxDef *d = &fx->def[p->def];
    double at = p->pos;
    int i, k, n = 0, shared = 0, wasRows = p->nRows, wasLines = p->nLines;
    bool same;
    int own[FX_LAYERS] = { 0 };
    p->from = fx_shift(d, p->note, knob_int(fx, p, T_DEGREES, 0, -999, 999)) + knob_int(fx, p, T_OCTAVE, 0, -8, 8) * d->period;
    members(fx, p);
    p->nLines = 1;
    if ((d->flags & F_STEPS) == 0) {
        p->hit[0] = (FxHit){ 0, 0, 0, 0, 0 };
        n = 1;
    } else if ((d->flags & F_POLY) != 0) {
        p->nLines = imax(d->nLayers, 1);
        for (i = 0; i < d->nLayers; i++) for (k = 0; d->layer[i].on && k < d->layer[i].beats; k++) {
            int j;
            if (!beat_struck(&d->layer[i], k)) continue;
            /* In time, and layer by layer where they fall together. */
            for (j = n; j > 0 && p->hit[j - 1].i * d->layer[i].beats > k * d->layer[p->hit[j - 1].line].beats; j--) p->hit[j] = p->hit[j - 1];
            p->hit[j] = (FxHit){ i, k, 0, 0, 0 };
            n++;
        }
    } else {
        int8_t list[FX_LIST][2];
        int len = d->len > 0 ? d->len : imax(order_list(fx, p, 0, list), d->lastTyped);
        for (n = 0; n < imin(len, FX_STEPS); n++) p->hit[n] = (FxHit){ 0, n, 0, 0, 0 };
    }
    p->nRows = n;
    for (i = 0; i < FX_LAYERS; i++) p->line[i].nHits = 0;
    for (i = 0; i < n; i++) {
        FxHit *h = &p->hit[i];
        FxLine *l = &p->line[h->line];
        h->n = i;
        h->own = own[h->line]++;
        h->shared = (d->flags & F_POLY) != 0 && d->layer[h->line].plays == N_ORDER ? shared++ : 0;
        p->lineHit[h->line][l->nHits++] = (int16_t)i;
    }
    for (i = p->nLines; i < FX_LAYERS; i++) if (p->line[i].serial != 0) te_fx_let_go(e, (int)(p - fx->play), i);
    /* A new argument changes what the coming rows play, not which they are. */
    same = !edited && n == wasRows && p->nLines == wasLines;
    if (restart) p->pos = at = 0.0;
    for (i = 0; i < p->nLines; i++) {
        if (restart) { p->line[i].serial = 0; p->line[i].endAt = FX_OPEN; }
        if (restart || !same) seek(fx, p, i, at, restart);
    }
}

/* Where row h stands in a cycle, 0…1, and how much of it is its own. */
static double row_beat(const TaudFx *fx, const FxPlay *p, const FxHit *h, double *ms)
{
    const FxDef *d = &fx->def[p->def];
    double bend = dclamp(knob(fx, p, T_BEND, d->bend), -100.0, 100.0);
    int beats = (d->flags & F_POLY) != 0 ? d->layer[h->line].beats : imax(p->nRows, 1);
    double beat = fx_bend(bend, h->i / (double)beats);
    *ms = fx_bend(bend, (h->i + 1) / (double)beats) - beat;
    return beat;
}

/* Row h of the cycle's `loop`th time round: what the knobs say, moved by the
 * dice, under what is typed. A typed cell is exact: no knob and no throw moves
 * it, and a note typed in is not thrown out unless its chance is typed too. */
static void row_of(const TaudFx *fx, const FxPlay *p, const FxHit *h, int loop, FxRow *r)
{
    static const double lo[4] = { 0, 0, 1, -90 }, hi[4] = { 255, 255, 100, 95 };
    const FxDef *d = &fx->def[p->def];
    const bool poly = (d->flags & F_POLY) != 0, dice = (d->flags & F_DICE) != 0;
    const FxLayer *l = poly ? &d->layer[h->line] : NULL;
    int typedAt = poly ? d->poly[h->line][h->i] : d->even[h->i];
    const FxCell *t = typedAt >= 0 ? &d->cell[typedAt] : NULL;
    int mask = t != NULL ? t->mask : 0, order = knob_int(fx, p, T_ORDER, d->order, 0, ORDERS - 1), at, len, i;
    uint32_t turn = dice && (d->flags & F_AGAIN) != 0 ? p->key * 65536u + (uint32_t)loop : 0u;
    uint32_t id = poly ? (uint32_t)(h->line * 32 + h->i) : (uint32_t)h->i;
    int8_t list[FX_LIST][2];
    double x = poly ? h->i / (double)l->beats : h->i / (double)p->nRows, depth, width, amount, vol, pan, swing;
    bool tie;

    len = order_list(fx, p, turn, list);
    if (!poly || l->plays == N_ORDER || l->plays == N_OWN) {
        at = !poly ? h->i : l->plays == N_ORDER ? h->shared : h->own;
        r->note = list[at % len][0];
        r->oct = (poly ? l->oct : 0) + list[at % len][1];
        if (order == O_HELD && (loop > 0 || at > 0)) r->note = N_TIE;
    } else {
        r->note = l->plays;
        r->oct = l->oct;
    }
    if ((mask >> C_NOTE & 1) != 0) { r->note = t->note; r->oct = 0; }
    tie = r->note == N_TIE;

    r->deg = 0;
    r->cents = 0.0;
    r->gate = dclamp(knob(fx, p, T_GATE, d->gate), 1.0, 100.0);
    r->chance = dice && (mask >> C_NOTE & 1) == 0 ? dclamp(knob(fx, p, T_CHANCE, d->chance), 0.0, 100.0) : 100.0;
    r->thrown = (d->flags & F_ECHO) != 0 ? dclamp(knob(fx, p, T_THROW, d->thrown), 0.0, 100.0) : 0.0;
    depth = dclamp(knob(fx, p, T_VOLDEPTH, d->volDepth), 0.0, 100.0) / 100.0;
    width = dclamp(knob(fx, p, T_PANWIDTH, d->panWidth), 0.0, 100.0) * 1.27;
    vol = d->volShape == 1 ? 1.0 - x : d->volShape == 2 ? x : d->volShape == 3 ? h->i % 2 : 0.0;
    pan = d->panShape == 1 ? (h->i % 2 != 0 ? 1.0 : -1.0) : d->panShape == 2 ? 2.0 * x - 1.0
        : d->panShape == 3 ? 1.0 - fabs(4.0 * js_mod(x + 0.25, 1.0) - 2.0) : 0.0;
    vol = (poly ? l->vol : 255) * (1.0 - depth * vol);
    pan = (poly ? l->pan : 128) + width * pan;
    swing = dclamp(knob(fx, p, T_SWING, (poly ? l->swing : d->swing) * 100.0), 0.0, 99.0) / 50.0 - 1.0;
    /* Swing belongs to the beat: an odd phrase swings the other way next time. */
    r->late = poly ? (h->i % 2 != 0 ? swing * 100.0 : 0.0) + l->late
                   : ((uint32_t)loop * (uint32_t)p->nRows + (uint32_t)h->i) % 2 != 0 ? swing * 100.0 : 0.0;

    amount = dice ? dmax(0.0, knob(fx, p, T_DICE, 100.0)) / 100.0 : 0.0;
    if (amount > 0.0) {
        double *of[4] = { &vol, &pan, &r->gate, &r->late };
        uint32_t n = turn * (uint32_t)p->nRows + (uint32_t)h->n;
        const bool ofChord = r->note >= 0;  /* (below 0 a note thrown under the chord, not a rest) */
        for (i = 0; i < 8; i++) {
            double by = d->by[i] * amount, v;
            if (by == 0.0) continue;
            v = (d->flags & F_WANDER) != 0 ? fx_wander(d->seed, n, (uint32_t)i) : fx_rnd(d->seed, turn, id, (uint32_t)i) * 2.0 - 1.0;
            if (i < 3) {
                int step = (int)js_round(v * (by + 0.499));
                if (i == C_NOTE) { if (ofChord) r->note += step; }
                else if (i == C_OCT) r->oct += step;
                else r->deg += step;
            } else if (i == C_CENTS) {
                r->cents += v * by;
            } else {
                /* Off the end of its scale it comes back in: at full volume
                 * every throw still counts. */
                double *q = of[i - 4];
                *q += v * by;
                if (*q > hi[i - 4]) *q = 2.0 * hi[i - 4] - *q;
                else if (*q < lo[i - 4]) *q = 2.0 * lo[i - 4] - *q;
            }
        }
        /* Thrown off the chord's end: the same notes an octave on. */
        if (ofChord && d->by[C_NOTE] != 0 && (mask >> C_NOTE & 1) == 0) {
            int k = (int)floor((double)r->note / p->nOff);
            r->oct += k;
            r->note -= k * p->nOff;
        }
    }
    r->vol = dclamp(js_round(vol), 0.0, 255.0);
    r->pan = dclamp(js_round(pan), 0.0, 255.0);
    r->gate = dclamp(r->gate, 1.0, 100.0);
    r->late = dclamp(r->late, -90.0, 95.0);
    /* A held step moves the volume and the pan only where something says so. */
    if (tie && d->volShape == 0 && !(amount > 0.0 && d->by[C_VOL] != 0)) r->vol = -1.0;
    if (tie && d->panShape == 0 && !(amount > 0.0 && d->by[C_PAN] != 0)) r->pan = -1.0;
    if (t != NULL) {
        if ((mask >> C_NOTE & 1) != 0) r->note = t->note;
        if ((mask >> C_OCT & 1) != 0) r->oct = t->oct;
        if ((mask >> C_DEG & 1) != 0) r->deg = t->deg;
        if ((mask >> C_CENTS & 1) != 0) r->cents = t->cents;
        if ((mask >> C_VOL & 1) != 0) r->vol = t->vol;
        if ((mask >> C_PAN & 1) != 0) r->pan = t->pan;
        if ((mask >> C_GATE & 1) != 0) r->gate = t->gate;
        if ((mask >> C_LATE & 1) != 0) r->late = t->late;
        if ((mask >> C_CHANCE & 1) != 0) r->chance = t->chance;
        if ((mask >> C_THROW & 1) != 0) r->thrown = t->thrown;
    }
    r->out = dice && r->chance < 100.0 && fx_rnd(d->seed, turn, id, 40) * 100.0 >= r->chance;
}

/* ── striking ── */

static void log_event(TaudFx *fx, double at, int vi, int kind, int line, int row, int loop, double note, double vol, double pan)
{
    fx->log[fx->nLog++ % FX_LOG] = (FxLogged){ at, vi, kind, line, row, loop, note, vol, pan };
}

static void pend(TaudEngine *e, FxPend x)
{
    TaudFx *fx = e->fx;
    if (fx->nPend >= FX_PENDING) return;
    if (fx->nPend == fx->pendCap) {
        int cap = fx->pendCap != 0 ? fx->pendCap * 2 : 64;
        FxPend *q = (FxPend *)realloc(fx->pend, sizeof *q * (size_t)cap);
        if (q == NULL) { e->oom = true; return; }
        fx->pend = q;
        fx->pendCap = cap;
    }
    fx->pend[fx->nPend++] = x;
}

static bool of_line(const TaudVoice *b, int vi, int line)
{
    return b->fxSerial != 0 && b->isLayerChild && !b->fmOperator && b->sourceChannel == vi && (line < 0 || b->fxLine == line);
}

/* An articulation's note ends by its gate or with its key: a key-off — and where a
 * key-off would change nothing (a sample with no volume envelope and no
 * fade-out), a cut, or a gate would not be heard. */
static void end_voice(TaudEngine *e, TaudVoice *b)
{
    if (b->keyOff || b->pedalHeld) return;
    te_key_off(e, b, false);
    if (b->pedalHeld || b->opl != NULL || b->psg != NULL || b->formant != NULL || b->fmRig != NULL) return;
    if (te_plays_through_key_off(e, b)) return;
    if (!b->hasVolEnv && b->activeFadeoutStep == 0) te_start_cut_ramp(e, b);
}

/* Line `line` of lane vi (-1: all of them) lets its note go. */
void te_fx_let_go(TaudEngine *e, int vi, int line)
{
    int i, n = e->bgCount;  /* a release these start comes after them */
    for (i = 0; i < n; i++) if (of_line(e->bg[i], vi, line)) end_voice(e, e->bg[i]);
    for (i = 0; i < FX_LAYERS; i++) if (line < 0 || line == i) {
        e->fx->play[vi].line[i].serial = 0;
        e->fx->play[vi].line[i].endAt = FX_OPEN;
    }
}

/* What a strike throws ahead of itself: `level` of it a delay later, each repeat
 * a part of the last. They are ghosts, and sound on after the key. */
static void throw_ahead(TaudEngine *e, int vi, FxPlay *p, double note, double frac, double pan, double level, double dur)
{
    TaudFx *fx = e->fx;
    const FxDef *d = &fx->def[p->def];
    int repeats = knob_int(fx, p, T_REPEATS, d->repeats, 0, 32), k;
    double fall = dclamp(knob(fx, p, T_FALL, d->fall), 0.0, 100.0) / 100.0;
    double step = knob(fx, p, T_ECHOPITCH, d->echoPitch) * 4096.0 / 1200.0;
    double delay = d->echoNum / (double)d->echoDen;
    if (d->echoUnit == U_ROWS) delay *= e->tickRate;
    else if (d->echoUnit == U_MS) delay = delay / 1000.0 / (2.5 / TE_TICK_BPM(e));
    delay = dmax(delay, 0.25);
    for (k = 1; k <= repeats; k++) {
        double at = pan;
        if ((d->flags & F_PINGPONG) != 0) at = k % 2 != 0 ? 32.0 : 224.0;
        if (level * frac < 1.0 / 512.0) break;
        pend(e, (FxPend){ P_ECHO, vi, 0, e->voices[vi].laneInst, 0, delay * k, note + step * k, frac * level, at, dmin(dur, delay) });
        level *= fall;
    }
}

/* Strike one note of lane vi's key, or an echo of it. `frac`: its volume as a
 * part of the lane's note's; `pan` 0…255, the middle being the note's own place. */
static void strike(TaudEngine *e, int vi, int inst, double note, double frac, double pan, int line, uint32_t serial, bool echo)
{
    TaudFx *fx = e->fx;
    const FxPlay *p = &fx->play[vi];
    TaudFxNote t;
    if (note < 0x20 || note > 0xffff) return;
    t.line = line;
    t.serial = serial;
    t.offset = note - p->note;
    t.frac = frac;
    t.pan = pan - 128.0;
    t.bare = p->bare;
    t.seedPan = p->seedPan;
    t.seedElevation = p->seedElevation;
    t.echo = echo;
    te_trigger_fx_note(e, vi, inst, note, &t);
}

static void fire(TaudEngine *e, int vi, FxPlay *p, const FxAhead *a, double now)
{
    TaudFx *fx = e->fx;
    const FxDef *d = &fx->def[p->def];
    const FxHit *h = &p->hit[a->hit];
    FxLine *l = &p->line[h->line];
    FxRow r;
    double ms, dur, since;
    int k, n = p->nOff, first, last, strum;
    bool open = false;
    if ((d->flags & F_STEPS) == 0) {    /* the chord alone, held as long as the key */
        r = (FxRow){ N_ALL, 0, 0, 0.0, 255.0, 128.0, 100.0, 0.0, 100.0, (d->flags & F_ECHO) != 0 ? d->thrown : 0, false };
        r.thrown = (d->flags & F_ECHO) != 0 ? dclamp(knob(fx, p, T_THROW, d->thrown), 0.0, 100.0) : 0.0;
        ms = 1.0;
        open = true;
    } else {
        int after = -1;
        row_of(fx, p, h, a->loop, &r);
        row_beat(fx, p, h, &ms);
        /* Held on where a hold comes next — in time: one step may be earlier
         * than the one before it. */
        for (k = 0; k < l->nAhead; k++) if (after < 0 || l->ahead[k].at < l->ahead[after].at) after = k;
        if (after >= 0) {
            FxRow q;
            row_of(fx, p, &p->hit[l->ahead[after].hit], l->ahead[after].loop, &q);
            open = q.note == N_TIE && !q.out;
        }
    }
    log_event(fx, now, vi, 0, h->line, a->hit, a->loop, 0, 0, 0);
    if (r.note == N_TIE && !r.out) {
        int i;
        if (l->serial == 0) return;
        for (i = 0; i < e->bgCount; i++) if (of_line(e->bg[i], vi, h->line)) te_fx_voice_moved(e, e->bg[i], r.vol, r.pan);
        if (r.vol >= 0.0 || r.pan >= 0.0) log_event(fx, now, vi, 3, h->line, a->hit, a->loop, 0, r.vol, r.pan);
        l->endAt = open ? FX_OPEN : a->at + ms * l->gate;
        return;
    }
    if (r.note == N_REST || r.out) {
        if (l->serial != 0) { te_fx_let_go(e, vi, h->line); log_event(fx, now, vi, 1, h->line, a->hit, a->loop, 0, 0, 0); }
        return;
    }
    te_fx_displace(e, vi, h->line);
    if (++fx->serial == 0) fx->serial = 1;
    l->serial = fx->serial;
    l->struck = true;
    l->gate = r.gate / 100.0;
    l->endAt = open ? FX_OPEN : a->at + ms * l->gate;
    /* When in this tick it falls: what it schedules counts from there. (Below 0,
     * where it fell past the last frame of the tick before.) */
    since = (d->flags & F_TICKS) != 0 || p->rate <= 0.0 ? 0.0 : dclamp((a->at - p->pos) / p->rate, -1.0, 1.0);
    /* …and how long it is to sound, in ticks: on whole ticks, till the one it ends at. */
    dur = open || p->rate <= 0.0 ? 1e9
        : (d->flags & F_TICKS) != 0 ? dmax(1.0, floor((l->endAt - p->pos + FX_EPS) / p->rate + 0.5)) : ms * l->gate / p->rate;
    strum = (d->flags & F_CHORD) != 0 ? knob_int(fx, p, T_STRUM, d->strum, 0, 255) : 0;
    first = r.note == N_ALL ? 0 : r.note;
    last = r.note == N_ALL ? n - 1 : r.note;
    for (k = first; k <= last; k++) {
        int o = (int)floor((double)k / n);
        double note = p->from + p->off[k - o * n] + (o + r.oct) * d->period, frac, wait = (k - first) * (double)strum;
        note = fx_shift(d, note, r.deg) + r.cents * 4096.0 / 1200.0;
        if (note < 0x20 || note > 0xffff) continue;
        frac = r.vol / 255.0 * p->offVol[k - o * n] / 255.0;
        if (wait > 0.0) {
            /* (With a sixteenth of a tick to sound in, or not at all.) */
            if (dur - wait > 0.0625) pend(e, (FxPend){ P_STRUM, vi, h->line, 0, l->serial, since + wait, note, frac, r.pan, 0.0 });
        } else {
            strike(e, vi, e->voices[vi].laneInst, note, frac, r.pan, h->line, l->serial, false);
            log_event(fx, now, vi, 2, h->line, a->hit, a->loop, note, frac * 255.0, r.pan);
        }
        if (r.thrown > 0.0 && (d->flags & F_ECHO) != 0) {
            int at = fx->nPend;
            throw_ahead(e, vi, p, note, frac, r.pan, r.thrown / 100.0, dur);
            for (; at < fx->nPend; at++) fx->pend[at].at += since + wait;
        }
    }
}

/* Keep the coming rows of a line in sight. */
static void look_ahead(const TaudFx *fx, FxPlay *p, int i)
{
    const FxDef *d = &fx->def[p->def];
    FxLine *l = &p->line[i];
    while (l->nAhead < FX_AHEAD && l->nHits > 0) {
        FxAhead *a = &l->ahead[l->nAhead];
        if (l->nextHit >= l->nHits) { l->nextHit = 0; l->nextLoop++; }
        if (l->nextLoop > 0 && ((d->flags & F_LOOP) == 0 || (d->flags & F_STEPS) == 0)) return;
        a->hit = p->lineHit[i][l->nextHit];
        a->loop = l->nextLoop;
        a->at = row_at(fx, p, i, l->nextHit++, a->loop);
        l->nAhead++;
    }
}

static void run_pending(TaudEngine *e, double at, const FxPlay *p, int line);

/* What is due on lane vi's key by phase `at`: rows in their order, and before
 * any row what comes first: the end of a note, or a strummed one, though both
 * fall on one frame. */
static void run_play(TaudEngine *e, int vi, FxPlay *p, double at, double now)
{
    int i, guard;
    for (i = 0; i < p->nLines; i++) {
        FxLine *l = &p->line[i];
        const bool ticks = (e->fx->def[p->def].flags & F_TICKS) != 0;
        l->struck = false;
        for (guard = 0; guard < 256; guard++) {
            int k, best = -1;
            FxAhead a;
            look_ahead(e->fx, p, i);
            for (k = 0; k < l->nAhead; k++) if (best < 0 || l->ahead[k].at < l->ahead[best].at) best = k;
            if (l->serial != 0 && !(ticks && l->struck) && l->endAt < at && (best < 0 || l->endAt < l->ahead[best].at - FX_EPS)) {
                te_fx_let_go(e, vi, i);
                log_event(e->fx, now, vi, 1, i, -1, 0, 0, 0, 0);
                continue;
            }
            if (best < 0 || l->ahead[best].at >= at) break;
            a = l->ahead[best];
            for (k = best; k + 1 < l->nAhead; k++) l->ahead[k] = l->ahead[k + 1];
            l->nAhead--;
            look_ahead(e->fx, p, i);
            if (!ticks && p->rate > 0.0) run_pending(e, (a.at - p->pos) / p->rate - FX_EPS, p, i);
            fire(e, vi, p, &a, now);
        }
    }
}

/* The strummed notes, the echoes and their ends due by tick `at`; or, given a
 * lane's key, the strummed notes of one line of it. */
static void run_pending(TaudEngine *e, double at, const FxPlay *p, int line)
{
    TaudFx *fx = e->fx;
    int i, guard;
    for (guard = 0; guard < 2 * FX_PENDING; guard++) {
        int best = -1, k;
        FxPend x;
        for (i = 0; i < fx->nPend; i++) {
            const FxPend *c = &fx->pend[i];
            if (c->at >= at || (best >= 0 && c->at >= fx->pend[best].at)) continue;
            if (p == NULL || (c->kind == P_STRUM && c->line == line && &fx->play[c->vi] == p)) best = i;
        }
        if (best < 0) return;
        x = fx->pend[best];
        for (k = best; k + 1 < fx->nPend; k++) fx->pend[k] = fx->pend[k + 1];
        fx->nPend--;
        if (x.kind == P_STRUM) {
            if (!fx->play[x.vi].on || fx->play[x.vi].line[x.line].serial != x.serial) continue;
            strike(e, x.vi, e->voices[x.vi].laneInst, x.note, x.frac, x.pan, x.line, x.serial, false);
            log_event(fx, x.at + fx->clock, x.vi, 2, x.line, -1, 0, x.note, x.frac * 255.0, x.pan);
        } else if (x.kind == P_ECHO) {
            if (++fx->serial == 0) fx->serial = 1;
            if (x.note < 0x20 || x.note > 0xffff) continue;
            strike(e, x.vi, x.inst, x.note, x.frac, x.pan, 0, fx->serial, true);
            log_event(fx, x.at + fx->clock, x.vi, 4, 0, -1, 0, x.note, x.frac * 255.0, x.pan);
            pend(e, (FxPend){ P_END, x.vi, 0, 0, fx->serial, x.at + x.dur, 0, 0, 0, 0 });
        } else {
            int n = e->bgCount;
            for (i = 0; i < n; i++) if (e->bg[i]->fxSerial == x.serial && !e->bg[i]->fmOperator && e->bg[i]->active) end_voice(e, e->bg[i]);
        }
    }
}

/* The next thing to happen, as a part of the tick now running. */
static double next_due(const TaudEngine *e)
{
    const TaudFx *fx = e->fx;
    double due = 2.0;
    int vi, i, k;
    for (vi = 0; vi < TOTAL_VOICES; vi++) {
        const FxPlay *p = &fx->play[vi];
        if (!p->on || p->rate <= 0.0 || (fx->def[p->def].flags & F_TICKS) != 0) continue;
        for (i = 0; i < p->nLines; i++) {
            const FxLine *l = &p->line[i];
            for (k = 0; k < l->nAhead; k++) due = dmin(due, (l->ahead[k].at - p->pos) / p->rate);
            if (l->serial != 0) due = dmin(due, (l->endAt - p->pos) / p->rate);
        }
    }
    for (i = 0; i < fx->nPend; i++) due = dmin(due, fx->pend[i].at);
    return due < 1.0 ? due : 2.0;
}

/* Everything up to `part` (0…1) of the tick now running. */
void te_fx_run(TaudEngine *e, double part)
{
    TaudFx *fx = e->fx;
    int vi;
    e->releaseCapHold = true;
    for (vi = 0; vi < TOTAL_VOICES; vi++) {
        FxPlay *p = &fx->play[vi];
        if (!p->on) continue;
        if ((fx->def[p->def].flags & F_TICKS) != 0) {
            /* On the ticks alone: at the one each is nearest. */
            if (part == 0.0) run_play(e, vi, p, p->pos + 0.5 * p->rate - FX_EPS, fx->clock);
        } else {
            run_play(e, vi, p, p->pos + part * p->rate + FX_EPS, fx->clock + part);
        }
    }
    run_pending(e, part + FX_EPS, NULL, 0);
    e->releaseCapHold = false;
    te_cap_background_voices(e);
    fx->due = next_due(e);
}

/* At every frame (mixer.c). */
void te_fx_frame(TaudEngine *e, double spt)
{
    if (e->samplesIntoTick >= e->fx->due * spt) te_fx_run(e, dmin(1.0, e->samplesIntoTick / spt));
}

/* A key is over: its voice has gone, was let go, faded or cut. The children are
 * seen out by it (tick.c follow_parent), then it goes. */
static void see_out(TaudEngine *e, int vi, FxPlay *p)
{
    TaudVoice *c = &e->voices[vi];
    int i;
    if (p->on) {
        if (c->keyOff) te_fx_let_go(e, vi, -1);
        p->on = false;
        p->drain = true;
    }
    if (c->noteWasCut) te_cut_layer_children(e, vi);
    if (c->rampOutSamples <= 0 && !c->noteWasCut) for (i = 0; i < e->bgCount; i++) if (e->bg[i]->active && of_line(e->bg[i], vi, -1)) return;
    c->active = c->ranOut = false;
    c->fxKey = false;
    p->drain = false;
}

/* At the start of every tick, after its row's events and before its effects. */
void te_fx_tick(TaudEngine *e)
{
    TaudFx *fx = e->fx;
    int vi, i;
    if (fx == NULL) return;
    fx->clock += 1.0;
    for (i = 0; i < fx->nPend; i++) fx->pend[i].at -= 1.0;
    for (vi = 0; vi < TOTAL_VOICES; vi++) {
        FxPlay *p = &fx->play[vi];
        TaudVoice *c = &e->voices[vi];
        if (p->nAct > 0 || p->on) {
            for (i = 0; i < p->nAct; i++) p->act[i].age += 1.0;
            if (!p->fresh) p->pos += p->rate;
            p->fresh = false;
            if (!c->active && !c->ranOut) play_stop(p);
            move_note(fx, p);
        }
        if (c->fxKey && (p->drain || !c->active || c->keyOff || c->noteFading || c->rampOutSamples > 0 || c->noteWasCut)) {
            see_out(e, vi, p);
        }
        if (p->on) p->rate = 1.0 / cycle_ticks(e, p);
    }
    te_fx_run(e, 0.0);
}

/* ── the lane ── */

/* A row's articulation commands, read before its note (row.c). */
void te_fx_cell(TaudEngine *e, int vi, const TaudCell *row, bool again)
{
    FxPlay *p = &e->fx->play[vi];
    const int op[2] = { row->effect, e->ts_wideCells ? row->effect2 : 0 }, arg[2] = { row->effectArg, row->effectArg2 };
    int i;
    for (i = 0; i < 2; i++) {
        int k = op[i] - OP_FX_A;
        p->rowDef[i] = !again && k >= 0 && k < FX_DEFS && e->fx->def[k].used ? k : -1;
        p->rowArg[i] = arg[i];
    }
}

static bool plays(const TaudFx *fx, int def) { return def >= 0 && (fx->def[def].flags & (F_CHORD | F_STEPS)) != 0; }

static void command(TaudFx *fx, FxPlay *p, int def, int arg)
{
    int i;
    for (i = 0; i < p->nAct && p->act[i].def != def; i++) {}
    if (i == FX_ACTS) return;
    if (i == p->nAct) p->nAct++;
    p->act[i].def = def;
    p->act[i].age = -1.0;       /* the tick now starting makes it 0 (te_fx_tick) */
    fx_digits(&fx->def[def], arg, p->act[i].v);
}

/* A new note on lane vi, whoever plays it: the last one's articulations are over,
 * its notes taking the New Note Action of their instrument. */
void te_fx_restruck(TaudEngine *e, int vi)
{
    FxPlay *p = &e->fx->play[vi];
    TaudVoice *c = &e->voices[vi];
    if (c->fxKey) {
        te_fx_displace(e, vi, -1);
        c->fxKey = false;
        c->active = c->ranOut = false;
    }
    play_stop(p);
}

/* The note of this row, if an articulation of the row plays notes: true when it has
 * been taken as a key. */
static void key_down(TaudEngine *e, int vi, int def, double note, int inst, int vol)
{
    FxPlay *p = &e->fx->play[vi];
    p->def = def;
    p->bare = inst == 0;
    p->seedPan = p->seedElevation = 0.0;
    te_trigger_fx_key(e, vi, note, inst, vol, &p->seedPan, &p->seedElevation);
    p->note = note;
    p->on = true;
    p->drain = false;
    p->fresh = true;
    p->rate = 0.0;
}

bool te_fx_strike(TaudEngine *e, int vi, double note, int inst, int vol)
{
    FxPlay *p = &e->fx->play[vi];
    int i, def = -1;
    for (i = 0; i < 2; i++) if (plays(e->fx, p->rowDef[i])) def = p->rowDef[i];
    if (def < 0) return false;
    te_fx_restruck(e, vi);
    key_down(e, vi, def, note, inst, vol);
    return true;
}

/* The row's commands take hold, its note struck or not. One that plays notes,
 * given to a note that sounds without it, takes that note over as its key. */
void te_fx_commands(TaudEngine *e, int vi)
{
    TaudFx *fx = e->fx;
    FxPlay *p = &fx->play[vi];
    TaudVoice *c = &e->voices[vi];
    int i;
    if (p->rowDef[0] < 0 && p->rowDef[1] < 0) return;
    if (!c->active) { p->rowDef[0] = p->rowDef[1] = -1; return; }
    for (i = 0; i < 2; i++) {
        int def = p->rowDef[i], vol = c->noteVolume;
        double note = c->fxKey ? p->note : c->noteVal;
        if (!plays(fx, def) || (p->on && p->def == def) || c->keyOff || c->noteFading) continue;
        if (!c->fxKey) te_maybe_spawn_background_for_nna(e, c, vi, 0);
        te_fx_restruck(e, vi);
        key_down(e, vi, def, note, 0, vol);
    }
    for (i = 0; i < 2; i++) {
        if (p->rowDef[i] >= 0) command(fx, p, p->rowDef[i], p->rowArg[i]);
        p->rowDef[i] = -1;
    }
    if (p->on) {
        if (p->fresh) p->key = p->keys++;
        build(e, p, p->fresh, false);
    }
    move_note(fx, p);
}

/* An audition through articulation `letter` (0…25): the piano on the Articulations view. */
void te_jam_articulation(TaudEngine *e, int vi, double note, int inst, int vol, int letter, int arg)
{
    TaudFx *fx = e->fx;
    int v = iclamp(vi, 0, TOTAL_VOICES - 1);
    FxPlay *p;
    if (fx == NULL || letter < 0 || letter >= FX_DEFS || !fx->def[letter].used) { te_jam_note(e, v, (int)note, inst, true); return; }
    te_audition_begins(e);
    p = &fx->play[v];
    p->rowDef[0] = letter;
    p->rowDef[1] = -1;
    p->rowArg[0] = arg;
    if (!te_fx_strike(e, v, note, inst, vol)) {
        te_jam_note(e, v, (int)note, inst, true);
        p->rowDef[0] = letter;
    }
    te_fx_commands(e, v);
    /* The key sounds from this moment, not from the next tick. */
    if (p->on) { p->rate = 1.0 / cycle_ticks(e, p); p->pos = -p->rate * dmin(1.0, e->samplesIntoTick * TE_TICK_BPM(e) / (e->rate * 2.5)); p->fresh = false; fx->due = 0.0; }
}

/* Lanes lo…hi fall silent by something that is not music: nothing more of
 * theirs is struck, an echo included. */
void te_fx_silence(TaudEngine *e, int lo, int hi)
{
    TaudFx *fx = e->fx;
    int i, n = 0;
    if (fx == NULL) return;
    for (i = lo; i <= hi && i < TOTAL_VOICES; i++) play_stop(&fx->play[i]);
    for (i = 0; i < fx->nPend; i++) if (fx->pend[i].vi < lo || fx->pend[i].vi > hi) fx->pend[n++] = fx->pend[i];
    fx->nPend = n;
}

/* Is anything still to be struck (an audition's echoes)? */
bool te_fx_waiting(const TaudEngine *e) { return e->fx != NULL && e->fx->nPend > 0; }

/* Back to the song's start: the dice count their keys from none. `keep`: the
 * chase's end, where they have been counted. */
void te_fx_reset(TaudEngine *e, bool keep)
{
    int i;
    if (e->fx == NULL) return;
    te_fx_silence(e, 0, TOTAL_VOICES - 1);
    e->fx->due = 2.0;
    for (i = 0; i < TOTAL_VOICES; i++) {
        e->voices[i].fxKey = false;
        if (!keep) e->fx->play[i].keys = 0;
    }
    if (!keep) { e->fx->clock = 0.0; e->fx->nLog = 0; }
}

/* The last events, for a test: nine numbers each, oldest first; returns how many. */
int te_fx_log(TaudEngine *e, double *out, int max)
{
    TaudFx *fx = e->fx;
    int n, i;
    if (fx == NULL) return 0;
    n = (int)(fx->nLog < FX_LOG ? fx->nLog : FX_LOG);
    if (n > max) n = max;
    for (i = 0; i < n; i++) {
        const FxLogged *g = &fx->log[(fx->nLog - (uint32_t)n + (uint32_t)i) % FX_LOG];
        double *o = out + 9 * i;
        o[0] = g->at; o[1] = g->vi; o[2] = g->kind; o[3] = g->line; o[4] = g->row; o[5] = g->loop;
        o[6] = g->note; o[7] = g->vol; o[8] = g->pan;
    }
    fx->nLog = 0;
    return n;
}
