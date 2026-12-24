#!/usr/bin/env python3
"""Record the ORIGINAL trackers playing OpenMPT's player tests, for openmpt-suite.js.

    python3 -B tools/originals.py [names…] [--format it|xm|s3m|mod] [--program P] [--jobs 10] [--force]

What plays what, and how it is driven, all without a display:

    it214    IT.EXE 2.14p3, ITSB16.MMX: filters, interpolation  keys: F9, Enter, F5
             and slow volume ramps
    it214sb  the same, ITSB16.DRV: none of the three            the same
    ft2      FT2.EXE 2.09, Sound Blaster 16                     plays the file it is started with
    st3gus   ST3.EXE 3.21, Gravis Ultrasound                    menu keys, the name, F5
    st3sb    ST3.EXE 3.21, Sound Blaster                        the same
    pt2      pt2-clone (of ProTracker 2.3D: no Amiga here)      plays the file it is started with

The DOS programs run in DOSBox Staging; its AUTOTYPE presses the keys and SDL's disk driver writes
the sound to a file (32-bit float, 48 kHz). They play in real time, `--jobs` at once. An original
does not change, so a recording is made once: <suite>/originals/<format>/<test>.<program>.flac,
24-bit, LEAD seconds before the song is due to start, with index.json beside them.

BLOCK matters: SDL's disk driver sleeps a block's time plus some 60 microseconds, so with blocks of
10 ms a recording runs 0.6 % fast in pitch and time and clicks. With 100 ms both are within 0.01 %
(measured on a song of known pitch and spacing, 2026-12-24).
"""
import struct
import argparse, array, concurrent.futures as cf, hashlib, json, os, re, shutil, subprocess, sys, tempfile, time

HOME = os.path.expanduser('~')
REF = os.path.join(HOME, 'Documents/tsvm/reference_materials')
SUITE = os.environ.get('OPENMPT_TESTS') or os.path.join(REF, 'openmpt-tests')
WAREHOUSE = '/media/torvald/Warehouse/_tmp_microtone-openmpt-suite'
WORK = os.environ.get('OPENMPT_WORK') or (WAREHOUSE if os.path.isdir(os.path.dirname(WAREHOUSE)) else tempfile.gettempdir())
OUT = os.path.join(SUITE, 'originals')
RATE, BLOCK, LEAD, TAIL = 48000, 4800, 0.5, 1.5

IT, FT2, ST3 = (os.path.join(REF, d) for d in ('sop/DOSBOXDIR/IT', 'fasttracker_2.09', 'screamtracker_3.21'))
SB = '[sblaster]\nsbtype=sb16\nsb_filter=off\nopl_filter=off\n[gus]\ngus=false\n'
GUS = '[sblaster]\nsbtype=none\noplmode=opl2\nopl_filter=off\n[gus]\ngus=true\ngus_filter=off\n'
ST3_KEYS = 'AUTOTYPE -w 3 -p 0.3 esc , enter , enter , , t period s 3 m , enter , , enter , , , f5'
# start: when the song begins, seconds into the recording (measured with a song that starts at once)
def filtered(driver):
    """IT's MMX driver mixing "MMX, Filtered", as Shift-F5 sets it: only so does IT
    play its resonant filters (FILTERS.TXT). The driver keeps the choice in its
    own file (SB16MMX.ASM MixMode, MixModeOffset); this is the working copy."""
    at = driver.index(b'\x00\x08' + b'\x00' * 7 + b'\x10\x60\x7f')     # DMASize, VolumeTable
    return driver[:at - 4] + struct.pack('<HH', 3, 3 * 60) + driver[at:]


PROGRAMS = {
    'it214': dict(format='it', name='Impulse Tracker 2.14p3 (MMX driver, filtered mixing)', set={'ITSB16.MMX': filtered}, exe=f'{IT}/IT.EXE', conf=SB, cpu='pentium_mmx', cycles=60000,
                  files=[f'{IT}/{f}' for f in ('IT.EXE', 'ITSB16.MMX', 'ITMIDI.CFG')], as_='T.IT', start=6.52,
                  run=['AUTOTYPE -w 3 -p 0.4 enter f9 , enter , f5', 'IT.EXE /sITSB16.MMX /x2'], playing=rb'P.l.a.y.i.n.g.'),
    'it214sb': dict(format='it', name='Impulse Tracker 2.14p3 (plain Sound Blaster driver)', exe=f'{IT}/IT.EXE', conf=SB, cpu='auto', cycles=60000,
                    files=[f'{IT}/{f}' for f in ('IT.EXE', 'ITSB16.DRV', 'ITMIDI.CFG')], as_='T.IT', start=6.52,
                    run=['AUTOTYPE -w 3 -p 0.4 enter f9 , enter , f5', 'IT.EXE /sITSB16.DRV /x2'], playing=rb'P.l.a.y.i.n.g.'),
    'ft2': dict(format='xm', name='FastTracker 2.09', exe=f'{FT2}/FT2.EXE', conf=SB, cpu='auto', cycles=30000,
                files=[f'{FT2}/FT2.EXE', f'{FT2}/FT2.CFG'], as_='T.XM', start=2.2, run=['FT2.EXE T.XM']),
    'st3gus': dict(format='s3m', name='Scream Tracker 3.21 (Gravis)', exe=f'{ST3}/ST3.EXE', conf=GUS, cpu='auto', cycles=20000,
                   files=[f'{ST3}/ST3.EXE'], as_='T.S3M', start=13.05, run=[ST3_KEYS, 'ST3.EXE']),
    'st3sb': dict(format='s3m', name='Scream Tracker 3.21 (Sound Blaster)', exe=f'{ST3}/ST3.EXE', conf=SB, cpu='auto', cycles=20000,
                  files=[f'{ST3}/ST3.EXE'], as_='T.S3M', start=13.05, run=[ST3_KEYS, 'ST3.EXE']),
    'pt2': dict(format='mod', name='pt2-clone', exe=f'{REF}/pt2-clone/src/pt2_replayer.c', start=0.1),
}


def quiet_env(home, raw):
    env = dict(os.environ, SDL_VIDEODRIVER='dummy', SDL_RENDER_DRIVER='software', SDL_AUDIODRIVER='disk',
               SDL_DISKAUDIOFILE=raw, XDG_CONFIG_HOME=home, HOME=home)
    env.pop('DISPLAY', None), env.pop('WAYLAND_DISPLAY', None)
    return env


def screen_says(pid, what):
    """Whether the emulated text screen (somewhere in DOSBox's memory) shows `what`."""
    try:
        mem = os.open(f'/proc/{pid}/mem', os.O_RDONLY)
        for line in open(f'/proc/{pid}/maps'):
            span, mode = line.split()[:2]
            a, b = (int(x, 16) for x in span.split('-'))
            if 'rw' in mode and 1 << 18 <= b - a <= 1 << 28:
                try:
                    if re.search(what, os.pread(mem, b - a, a), re.S):
                        return True
                except OSError:
                    pass
        return False
    except OSError:
        return None


def build_pt2():
    """pt2-clone, compiled out of its tree, with one line put right. An empty sample slot has no data pointer in
    ProTracker, and its trigger then plays one word, round and round (PT2.3D, file offset $13E80: MOVE.L n_start(A6),(A5);
    BNE; CLR.L n_loopstart(A6); length and replen 1): the next sample is taken up at once (PTSwapEmpty.mod). The clone has
    the branch and never a NULL pointer, so it plays a length of 0, which Paula counts as 65536 words of silence."""
    exe = os.path.join(WORK, 'pt2-clone-bin2')
    src = f'{REF}/pt2-clone/src'
    was, now = 'ch->n_start = &song->sampleData[s->offset];', 'ch->n_start = s->length ? &song->sampleData[s->offset] : NULL;'
    if not os.path.exists(exe):
        flags = subprocess.run(['sdl2-config', '--cflags', '--libs'], capture_output=True, text=True, check=True).stdout.split()
        c = [os.path.join(d, f) for d in (src, f'{src}/gfx', f'{src}/modloaders', f'{src}/smploaders') for f in sorted(os.listdir(d)) if f.endswith('.c')]
        text = open(f'{src}/pt2_replayer.c').read()
        assert text.count(was) == 1, 'pt2_replayer.c is another version'
        mended = os.path.join(WORK, 'pt2_replayer_mended.c')
        open(mended, 'w').write(text.replace(was, now))
        c = [mended if f == f'{src}/pt2_replayer.c' else f for f in c]
        subprocess.run(['gcc', '-DNDEBUG', '-O2', '-w', f'-I{src}', *c, *flags, '-lm', '-o', exe], check=True)
    return exe


def record(song, key, seconds):
    """`song` played by program `key` for `seconds`: (float samples from LEAD before its start, whether it said so)."""
    p = PROGRAMS[key]
    work = tempfile.mkdtemp(prefix=f'orig-{key}-', dir=WORK)
    home, raw = f'{work}/home', f'{work}/out.raw'
    try:
        os.makedirs(home)
        if key == 'pt2':
            # Amiga 1200 output, and the stereo mod2taud writes: a hard side at 1/8 of the way across
            # Samples past 64 kB play whole, as on an Amiga, whose lengths are words (AUDxLEN); the clone cuts them by default
            ini = open(f'{REF}/pt2-clone/release/other/protracker.ini').read()
            open(f'{work}/protracker.ini', 'w').write(ini.replace('STEREOSEPARATION=20', 'STEREOSEPARATION=75')
                                                           .replace('64K_LIMIT=TRUE', '64K_LIMIT=FALSE'))
            shutil.copy(song, f'{work}/t.mod')
            cmd = [build_pt2(), 't.mod']
        else:
            os.makedirs(f'{work}/c')
            for f in p['files']:
                shutil.copy(f, f'{work}/c/')
            for f, change in p.get('set', {}).items():
                path = f'{work}/c/{f}'
                was = open(path, 'rb').read()
                open(path, 'wb').write(change(was))
            shutil.copy(song, f"{work}/c/{p['as_']}")
            with open(f'{work}/d.conf', 'w') as f:
                f.write('[sdl]\noutput=texture\nfullscreen=false\n[dosbox]\nmemsize=16\nstartup_verbosity=quiet\n'
                        f"[cpu]\ncputype={p['cpu']}\ncpu_cycles={p['cycles']}\ncpu_cycles_protected={p['cycles']}\n"
                        f'[mixer]\nrate={RATE}\nblocksize={BLOCK}\nprebuffer=100\ncompressor=off\ncrossfeed=off\nreverb=off\n'
                        f"chorus=off\ndenoiser=off\n{p['conf']}[autoexec]\nmount c {work}/c\nc:\n" + '\n'.join(p['run']) + '\n')
            cmd = ['dosbox', '--noprimaryconf', '--nolocalconf', '--conf', f'{work}/d.conf']
        said, until = None, p['start'] + seconds + TAIL
        with open(f'{work}/log.txt', 'w') as log:
            dos = subprocess.Popen(cmd, env=quiet_env(home, raw), stdout=log, stderr=subprocess.STDOUT, cwd=work)
        t0 = time.time()
        try:
            if p.get('playing'):
                time.sleep(p['start'] + 0.7)
                said = screen_says(dos.pid, p['playing'])
            while time.time() - t0 < until + 20 and dos.poll() is None:
                have = os.path.getsize(raw) if os.path.exists(raw) else 0
                if have >= until * RATE * (4 if key == 'pt2' else 8):
                    break
                time.sleep(0.05)
        finally:
            dos.kill(), dos.wait()
        a = array.array('h' if key == 'pt2' else 'f')
        with open(raw, 'rb') as f:
            f.seek(int(max(0.0, p['start'] - LEAD) * RATE) * 2 * a.itemsize)
            a.frombytes(f.read(int((until - max(0.0, p['start'] - LEAD)) * RATE) * 2 * a.itemsize))
        return array.array('f', (x / 32768 for x in a)) if key == 'pt2' else a, said
    finally:
        shutil.rmtree(work, ignore_errors=True)


def save(samples, path):
    """24-bit FLAC."""
    os.makedirs(os.path.dirname(path), exist_ok=True)
    subprocess.run(['ffmpeg', '-v', 'error', '-y', '-f', 'f32le', '-ar', str(RATE), '-ac', '2', '-i', '-', '-c:a', 'flac',
                    '-sample_fmt', 's32', '-bits_per_raw_sample', '24', path], input=samples.tobytes(), check=True)


def length(song):
    """How long libopenmpt takes to play it."""
    said = subprocess.run(['openmpt123', '--info', song], capture_output=True).stdout.decode('latin1')
    m = re.search(r'^Duration[. ]*:\s*(?:(\d+):)?(\d+):([\d.]+)', said, re.M)
    return min(60.0, int(m[1] or 0) * 3600 + int(m[2]) * 60 + float(m[3])) if m else 10.0


def main():
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument('names', nargs='*'); ap.add_argument('--format'); ap.add_argument('--program', choices=PROGRAMS)
    ap.add_argument('--jobs', type=int, default=10); ap.add_argument('--force', action='store_true')
    a = ap.parse_args()
    os.makedirs(WORK, exist_ok=True)
    index_at = os.path.join(OUT, 'index.json')
    read = lambda: json.load(open(index_at)) if os.path.exists(index_at) else {}
    index, made = read(), {}
    jobs = []
    for key, p in PROGRAMS.items():
        f = p['format']
        if a.program not in (None, key) or a.format not in (None, f):
            continue
        for name in sorted(os.listdir(f'{SUITE}/{f}')):
            if a.names and name not in a.names and f'{f}/{name}' not in a.names:
                continue
            if a.force or f'{f}/{name}.{key}' not in index:
                jobs.append((f, name, key))
    if any(k == 'pt2' for *_, k in jobs):
        build_pt2()

    def one(job):
        f, name, key = job
        song = f'{SUITE}/{f}/{name}'
        secs = length(song) + 1.0
        samples, said = record(song, key, secs)
        save(samples, f'{OUT}/{f}/{name}.{key}.flac')
        exe = hashlib.sha256(open(PROGRAMS[key]['exe'], 'rb').read()).hexdigest()[:16]
        peak = max(max(samples), -min(samples)) if samples else 0.0
        return dict(program=PROGRAMS[key]['name'], sha256=exe, song=hashlib.sha256(open(song, 'rb').read()).hexdigest()[:16],
                    lead=LEAD if PROGRAMS[key]['start'] > LEAD else PROGRAMS[key]['start'], seconds=round(len(samples) / 2 / RATE, 2),
                    playing=said, peak=round(peak, 4))

    t0, done = time.time(), 0
    with cf.ThreadPoolExecutor(a.jobs) as pool:
        for fut, job in {pool.submit(one, j): j for j in jobs}.items():
            f, name, key = job
            try:
                made[f'{f}/{name}.{key}'] = r = fut.result()
                done += 1
                print(f"{f}/{name} {key}: {r['seconds']} s, peak {r['peak']}{'' if r['playing'] in (None, True) else '  NOT PLAYING'}", flush=True)
            except Exception as e:                                  # noqa: BLE001 — one test, not the run
                print(f'{f}/{name} {key}: {type(e).__name__}: {e}', flush=True)
    os.makedirs(OUT, exist_ok=True)
    json.dump(dict(sorted({**read(), **made}.items())), open(index_at, 'w'), indent=1)      # another run may have written
    print(f'{done} of {len(jobs)} recorded in {time.time() - t0:.0f} s')


if __name__ == '__main__':
    main()
