"""samplefit.py — fitting SoundFont samples into a Taud sample pool.

A Taud sample is at most 65535 frames (an instrument's length and loop fields
are 16-bit) and a bank's samples share one pool of at most 256 MiB. A SoundFont's are
neither. These are the rules that make one fit — moved here from midi2taud's
build_sample_inst_bin, which calls them for a .sf2 conversion; a Taud Sound
Archive keeps its samples as the SoundFont had them, and the app fits a
program with the same rules when it imports it (core/format/samplefit.js, the
JavaScript twin of this file: a change to one is a change to the other, and
test/node/samplefit.test.js runs both on the same samples).

    fit_samples(samples, loops_of, budget, force_synth_loop, log)

`samples` are objects with these attributes (midi2taud's MonoSample has them):

    data         bytes — the 8-bit sample ($80 = zero), mono or left
    data_r       bytes or None — a stereo sample's right channel, as long
    rate         its rate in Hz
    loop_native  (begin, end) of its own loop in its frames, or None (unlooped)
    one_shot     optional, default False: it plays to its end (Taud loop mode 3),
                 so nothing of it may be cut
    name         for the log

and gain, in place:

    ratio        the factor its frames, rate and loop points were scaled by
    synth_loop   (begin, end) of a loop synthesized in its new frames, or None
    synth_decay  seconds: a synthesized loop under the peak→0 decay envelope
                 (synth_decay_vol_env) the instrument must take instead of its
                 own, or None

`loops_of(s)` gives every loop an instrument plays out of `s`, in its native
frames: a resample picks the ratio that keeps the shortest a whole number of
frames (taud_common.loop_resample_ratio).

The rules (TAUD_CONVERSION_NOTES.md §7.4, TAUD_SOUND_ARCHIVE.md §9.4):

  0. A one-shot over 65535 frames is resampled whole to fit, at any rate.
  1. A sample over 65535 frames whose rate, fitted to 65535 frames, stays at
     or above 32 kHz is resampled whole to fit.
  2. Below that, it is resampled to 32 kHz and kept to its first 65535 frames:
       - unlooped: a seam-matched loop is synthesized near the end, and the
         note fades to silence over SF2_SYNTH_DECAY_SEC (synth_decay);
       - looped, the loop inside those frames: the loop is kept;
       - looped beyond them, with force_synth_loop: a loop is synthesized
         and the decay applied, as unlooped;
       - looped beyond them, at least LOOP_KEEP_MIN of the loop inside: a
         loop is synthesized, the instrument's own envelope kept;
       - otherwise: resampled whole to fit (rule 1, below 32 kHz).
  3. When the samples together exceed `budget` bytes, every one is resampled
     by budget / total (a synthesized loop scaled with it).
"""

from taud_common import (
    SAMPLE_LEN_LIMIT, SAMPLE_POOL_MAX, resample_bandlimited, loop_resample_ratio,
    scale_loop, nearest_minifloat, MINUFLOAT_LUT,
)

SF2_RESAMPLE_FLOOR_HZ = 32000        # TSVM native audio rate (= full-bandwidth floor)
# Min fraction of a far loop that must survive the 65535-frame cap for the keep-32 kHz
# (synthesized loop) path to be taken instead of downsampling the whole sample below
# 32 kHz. Keeps brightness when the loop barely overflows (open hi-hat), still downsamples
# a genuinely far loop so its sustain timbre is not gutted.
LOOP_KEEP_MIN         = 0.5
SF2_SYNTH_DECAY_SEC   = 10.0         # looped-note fade-to-silence span (from note-on)
SF2_LOOP_HINT         = 8192         # spec's "last 8192 samples" → MAX loop period searched
SF2_LOOP_MIN_PERIOD   = 512          # min loop period (avoid buzzy ultra-short loops)
SF2_LOOP_MATCH_WIN    = 256          # forward-window length used to score a loop seam
SF2_LOOP_MATCH_STEP   = 2            # stride within the match window (speed/quality trade)
SF2_LOOP_COARSE_STEP  = 32           # period stride for the coarse search pass

ENV_FULL = 255                       # an 8-bit volume envelope's full node (File Format §7.2)
ENV_PRESENT_BIT = 0x2000             # P — envelope present (LOOP-word bit 13)


def synth_sustain_loop(data: bytes, cap: int, hint: int):
    """Pick a near-seamless forward loop near the end of a resampled, originally
    UN-looped sample, and truncate it to <= `cap` frames. Returns
    (body, loop_start, loop_end) with the loop region [loop_start, loop_end)
    (loop_end exclusive — matches the engine's mode-1 wrap).

    The loop is chosen by minimising the sum-of-squared-difference between the
    W-frame windows that FOLLOW loop_start and loop_end. Forward playback wraps
    loop_end -> loop_start, so matching data[loop_start+k] ~= data[loop_end+k]
    makes the post-wrap texture continue the pre-wrap texture seamlessly (the k=0
    term also matches the immediate seam value). `hint` (the spec's "last 8192
    samples") is the MAXIMUM loop period searched, NOT taken at face value: the
    analysis settles on the smoothest-looping period in [SF2_LOOP_MIN_PERIOD, hint]
    via a coarse sweep refined locally."""
    keep = min(len(data), cap)
    W    = SF2_LOOP_MATCH_WIN
    # loop_end sits W frames before the kept end so the forward match window
    # [loop_end, loop_end + W) stays within the data.
    loop_end = keep - W
    p_max = min(hint, loop_end)
    p_min = min(SF2_LOOP_MIN_PERIOD, p_max)
    if loop_end <= p_min:                      # too short to loop (not expected in case 3)
        return data[:keep], max(0, keep - 2), keep

    def seam_err(ls: int) -> int:
        s  = 0
        le = loop_end
        for k in range(0, W, SF2_LOOP_MATCH_STEP):
            d = data[ls + k] - data[le + k]
            s += d * d
        return s

    best_p = p_min
    best_e = seam_err(loop_end - best_p)
    p = p_min + SF2_LOOP_COARSE_STEP
    while p <= p_max:
        e = seam_err(loop_end - p)
        if e < best_e:
            best_e, best_p = e, p
        p += SF2_LOOP_COARSE_STEP
    lo = max(p_min, best_p - SF2_LOOP_COARSE_STEP)
    hi = min(p_max, best_p + SF2_LOOP_COARSE_STEP)
    for p in range(lo, hi + 1):
        e = seam_err(loop_end - p)
        if e < best_e:
            best_e, best_p = e, p

    loop_start = max(0, min(loop_end - 2, loop_end - best_p))
    return data[:keep], loop_start, loop_end


def _env_seg_count(t_sec: float) -> int:
    """midi2taud._env_seg_count: linear segments for an exponential ramp."""
    return max(3, min(8, 2 + round(t_sec / 2.0)))


def synth_decay_vol_env(decay_sec: float) -> dict:
    """Volume-envelope block for a synthesized-loop sample: an immediate peak that
    decays exponentially (linear-dB) to silence over `decay_sec`, with NO sustain
    or loop wrap. The looped sample would otherwise sound forever; this envelope
    fades it from the instant the note fires and — because there is no wrap — the
    engine's 'envelope ends at 0 => cut' rule retires the voice once it reaches
    the terminal 0 node, ~decay_sec after firing, regardless of key state. The
    drop spans the ~36 dB the 6-bit 63 -> 1 range spanned; the final node is a
    true 0 terminator. -> {'loop', 'sustain', 'nodes': 25 × (value, minifloat)}"""
    DROP_CB = 360.0
    n   = _env_seg_count(decay_sec)
    seg = decay_sec / n
    pts = [(ENV_FULL, seg)]                    # peak, held one segment then decays
    for i in range(1, n):
        v = round(ENV_FULL * 10.0 ** (-(DROP_CB * (i / n)) / 200.0))
        pts.append((max(1, min(ENV_FULL, v)), seg))
    pts.append((0, 0.0))                       # terminal 0 node => fall-through cut
    nodes = [(v, nearest_minifloat(d)) for v, d in pts[:25]]
    while len(nodes) < 25:
        nodes.append((0, 0))
    return {'loop': ENV_PRESENT_BIT, 'sustain': 0, 'nodes': nodes}


# midi2taud draws a release (_release_leg) this much ahead of itself, since a node is
# heard a tick after it is read: a tick at 250 BPM, the tempo most conversions run at.
LEG_LAG_SEC = 0.01


def release_fade_seconds(nodes, sustain: int):
    """The fade that stands for a volume envelope's own release — the nodes after
    the one its sustain holds, midi2taud's release leg — where a synthesized
    loop's envelope takes that envelope's place: the time the release takes to
    fall 20 dB, LEG_LAG_SEC given back, which is what midi2taud._zone_fadeout gives
    a release that falls evenly in dB. None where it has no release of its own.
    `nodes` 25 × (value, minifloat), `sustain` the SUSTAIN word."""
    k = sustain & 0x1F
    if not (sustain & 0x20) or (sustain >> 8 & 0x1F) != k or nodes[k][0] == 0 or nodes[k][1] == 0:
        return None
    goal, t = nodes[k][0] / 10.0, 0.0
    while k < 24 and nodes[k][1]:
        v0, v1, d = nodes[k][0], nodes[k + 1][0], MINUFLOAT_LUT[nodes[k][1]]
        if v1 <= goal:
            return LEG_LAG_SEC + t + d * (v0 - goal) / (v0 - v1)
        t += d
        k += 1
    return None if nodes[k][0] else LEG_LAG_SEC + t


def _rescale_right(ms, transform):
    """Apply the same length-changing transform to a stereo sample's right
    channel and clamp it to the left channel's length — the two spans share
    one set of loop points and one sample_length, so they must stay exactly
    frame-aligned however the fitting below reshapes them."""
    if not ms.data_r:
        return
    r = transform(ms.data_r)
    n = len(ms.data)
    ms.data_r = r[:n] if len(r) >= n else r + bytes([0x80]) * (n - len(r))


def _quiet(msg):
    pass


def fit_samples(samples, loops_of, budget: int = SAMPLE_POOL_MAX,
                force_synth_loop: bool = False, log=_quiet):
    """Fit every sample of `samples` (the module's description) to the 65535-frame
    cap, then all of them together into `budget` bytes. In place. Returns what
    the last step resampled them all by, 1.0 where they fitted without it."""

    def _loops(ms):
        """The loops `ms` will be written with, in its CURRENT frames."""
        if ms.synth_loop is not None:
            return [ms.synth_loop]
        return [(b * ms.ratio, e * ms.ratio) for b, e in loops_of(ms)]

    # Per-sample u16 cap. A sample over the 65535-frame limit is shrunk one of two
    # ways: downsample the whole thing when that keeps the rate >= 32 kHz; otherwise
    # resample to the 32 kHz floor, keep the first 65535 frames and synthesize a
    # sustain loop + decay (or keep a loop of its own that fits).
    for ms in samples:
        native_len = len(ms.data)
        if native_len <= SAMPLE_LEN_LIMIT:
            continue
        r_fit    = SAMPLE_LEN_LIMIT / native_len
        rate_fit = ms.rate * r_fit
        r32      = SF2_RESAMPLE_FLOOR_HZ / ms.rate
        # loop start/end in 32 kHz frames (0 when unlooped) decide whether a 32 kHz render
        # still contains the loop within the 65535-frame cap.
        ls32 = round(ms.loop_native[0] * r32) if ms.loop_native else 0
        le32 = round(ms.loop_native[1] * r32) if ms.loop_native else 0

        def _fit_whole():
            """(1)/(2) downsample the WHOLE sample to <= 65535 frames. Used when the
            fitted rate stays >= 32 kHz, or as the fall-back for a looped sample whose
            loop sits past the cap at 32 kHz (only fit-to-cap keeps that far loop)."""
            # The ratio that keeps the loop a whole number of frames, and the ratio
            # itself — not len(out)/len(in) — is what the rate follows.
            r = loop_resample_ratio(r_fit, _loops(ms))
            ms.data   = resample_bandlimited(ms.data, r)
            _rescale_right(ms, lambda d: resample_bandlimited(d, r))
            ms.ratio *= r

        def _synth_path(decay=True):
            """(2) resample to the 32 kHz floor (full bandwidth), keep the first 65535
            frames and synthesize a near-seamless sustain loop near the end. With
            `decay` (the default) also install a peak->0 vol-envelope that fades the
            looped note to silence from note-on — needed for UNLOOPED samples, which have
            no natural ending. A sample that ALREADY had a loop keeps its own vol-env
            (`decay=False`): its sustain is genuine, so a held note must NOT droop.
            synth_loop takes precedence over any real loop in the record/patch writers."""
            resampled = resample_bandlimited(ms.data, r32)
            ms.ratio *= r32                            # effective rate -> 32 kHz
            ms.data   = resampled
            body, ls, le = synth_sustain_loop(ms.data, SAMPLE_LEN_LIMIT, SF2_LOOP_HINT)
            ms.data        = body
            # The synth loop only truncates and picks loop points, so the right
            # channel takes the same resample and the same cut.
            _rescale_right(ms, lambda d: resample_bandlimited(d, r32))
            ms.synth_loop  = (ls, le)
            ms.synth_decay = SF2_SYNTH_DECAY_SEC if decay else None
            return ls, le, len(body)

        if getattr(ms, 'one_shot', False):
            # (0) it plays to its end: nothing of it may be cut, at any rate
            _fit_whole()
            log(f"  info: '{ms.name}' {native_len} frames > 64K cap, a one-shot; "
                f"resampling whole by {r_fit:.4f} (rate {rate_fit:.0f} Hz)")
        elif rate_fit >= SF2_RESAMPLE_FLOOR_HZ:
            _fit_whole()
            log(f"  info: '{ms.name}' {native_len} frames > 64K cap; "
                f"resampling by {r_fit:.4f} (rate {rate_fit:.0f} Hz)")
        elif ms.loop_native is None:
            # No loop: synthesize one at the 32 kHz floor.
            ls, le, n = _synth_path()
            log(f"  info: '{ms.name}' {native_len} frames > 64K cap, long & unlooped; "
                f"32 kHz, kept {n} frames, synth loop [{ls}..{le}] "
                f"+ {SF2_SYNTH_DECAY_SEC:.0f}s decay")
        elif le32 <= SAMPLE_LEN_LIMIT - 2:
            # Looped, and the loop fits at the 32 kHz floor: resample to 32 kHz and
            # keep the first 65535 frames. The loop points (native * ratio) land
            # within the kept data, so the loop + envelope are preserved at full
            # bandwidth (a sustain-loop release tail past loop_end is cut to fit).
            r = loop_resample_ratio(r32, _loops(ms))   # loops stay whole frames
            resampled = resample_bandlimited(ms.data, r)
            ms.ratio *= r
            ms.data   = resampled[:SAMPLE_LEN_LIMIT]
            _rescale_right(ms, lambda d: resample_bandlimited(d, r)[:SAMPLE_LEN_LIMIT])
            log(f"  info: '{ms.name}' {native_len} frames > 64K cap, long & looped; "
                f"32 kHz, kept first {len(ms.data)} frames (loop_end {le32})")
        elif force_synth_loop:
            # Looped, far loop, forced: drop the genuine loop and synthesize one at the
            # 32 kHz floor rather than muffling the whole sample. Full bandwidth + a
            # 10 s decay, at the cost of the real sustain.
            ls, le, n = _synth_path()
            log(f"  info: '{ms.name}' {native_len} frames > 64K cap, long, looped, far "
                f"loop; FORCED synth: 32 kHz, kept {n} frames, synth loop [{ls}..{le}] "
                f"+ {SF2_SYNTH_DECAY_SEC:.0f}s decay")
        elif le32 - ls32 > 0 and (SAMPLE_LEN_LIMIT - ls32) >= LOOP_KEEP_MIN * (le32 - ls32):
            # Loop END past the cap at 32 kHz but the loop START fits and MOST of the
            # loop is retained: keep the 32 kHz floor and SYNTHESIZE a seamless sustain
            # loop in the kept data, rather than downsampling the WHOLE sample below
            # 32 kHz — a sub-32 kHz sample is re-stretched by the engine, a second
            # resample that audibly dulls bright percussion (GeneralUser-GS's open
            # hi-hat). decay=False: the sample had a genuine loop, so it keeps its own
            # vol-env (a held note sustains via the synth loop and ends on key-off).
            ls, le, n = _synth_path(decay=False)
            log(f"  info: '{ms.name}' {native_len} frames > 64K cap, long & looped, loop "
                f"end just past cap ({100*(SAMPLE_LEN_LIMIT-ls32)//(le32-ls32)}% in cap); "
                f"kept 32 kHz, synth loop [{ls}..{le}] (natural vol-env kept)")
        else:
            # Looped but the loop sits past the 65535-frame cap at 32 kHz (a far-end
            # sustain loop on a multi-second sample): the floor rate can't hold it, so
            # downsample the whole sample to fit — the ratio-scaled loop stays valid,
            # at a sub-32 kHz rate.
            _fit_whole()
            log(f"  info: '{ms.name}' {native_len} frames > 64K cap, long, looped, "
                f"far loop; fit-to-cap by {r_fit:.4f} (rate {ms.rate * r_fit:.0f} Hz)")

    # The pool: every sample resampled down by one factor; synthesized loop points
    # ride the same ratio so the loop stays valid in the shrunken data.
    total = sum(len(ms.data) + len(ms.data_r or b'') for ms in samples)
    if total > budget:
        g = budget / total
        log(f"  info: sample pool overflow ({total} bytes); resampling all by {g:.4f}")
        for ms in samples:
            r = loop_resample_ratio(g, _loops(ms))
            ms.data = resample_bandlimited(ms.data, r)
            _rescale_right(ms, lambda d: resample_bandlimited(d, r))
            ms.ratio *= r
            if ms.synth_loop is not None:
                ms.synth_loop = scale_loop(ms.synth_loop[0], ms.synth_loop[1], r,
                                           len(ms.data) - 1)
        return g
    return 1.0


def capped_frames(frames: int, rate: int, loop_native, loops, force_synth_loop: bool = False) -> int:
    """How many frames a sample of `frames` at `rate` keeps once fit_samples
    has capped it (before any pool step), from its geometry alone — what an
    archive's index states as a program's fitted size (TAUD_SOUND_ARCHIVE.md
    §4.1) without resampling a frame. The branches are fit_samples' own."""
    if frames <= SAMPLE_LEN_LIMIT:
        return frames
    r_fit = SAMPLE_LEN_LIMIT / frames
    r32 = SF2_RESAMPLE_FLOOR_HZ / rate
    ls32 = round(loop_native[0] * r32) if loop_native else 0
    le32 = round(loop_native[1] * r32) if loop_native else 0
    out = lambda r: max(1, int(frames * r))  # noqa: E731 — the resampler's length
    if rate * r_fit >= SF2_RESAMPLE_FLOOR_HZ:
        return out(loop_resample_ratio(r_fit, loops))
    if loop_native is None or force_synth_loop and le32 > SAMPLE_LEN_LIMIT - 2:
        return min(out(r32), SAMPLE_LEN_LIMIT)
    if le32 <= SAMPLE_LEN_LIMIT - 2:
        return min(out(loop_resample_ratio(r32, loops)), SAMPLE_LEN_LIMIT)
    if le32 - ls32 > 0 and (SAMPLE_LEN_LIMIT - ls32) >= LOOP_KEEP_MIN * (le32 - ls32):
        return min(out(r32), SAMPLE_LEN_LIMIT)
    return out(loop_resample_ratio(r_fit, loops))
