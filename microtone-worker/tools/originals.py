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
    pt23d    PT2.3D, an Amiga 1200                              Disk Op., Load Module, the file, right Alt

The DOS programs run in DOSBox Staging; its AUTOTYPE presses the keys and SDL's disk driver writes
the sound to a file (32-bit float, 48 kHz). They play in real time, `--jobs` at once. An original
does not change, so a recording is made once: <suite>/originals/<format>/<test>.<program>.flac,
24-bit, LEAD seconds before the song is due to start, with index.json beside them.

BLOCK matters: SDL's disk driver sleeps a block's time plus some 60 microseconds, so with blocks of
10 ms a recording runs 0.6 % fast in pitch and time and clicks. With 100 ms both are within 0.01 %
(measured on a song of known pitch and spacing, 2026-12-24).

ProTracker runs in FS-UAE, whose own Kickstart (AROS) starts it. It has no key for loading, so an X server of
its own (Xvfb) moves a mouse. ProTracker's variables, read in the emulated memory, say when the module is there
and when it plays. The sound is taken as Paula's emulation hands it to OpenAL (TAP): what comes out of OpenAL has
been played up to 10 cents fast or slow, by turns, to keep a buffer filled. An Amiga plays two channels hard left and two
hard right: the recording has them where mod2taud puts them, an eighth of the way across (WIDTH).
"""
import struct
import argparse, array, concurrent.futures as cf, contextlib, ctypes, hashlib, json, os, re, shutil, subprocess, sys, tempfile, time

HOME = os.path.expanduser('~')
REF = os.path.join(HOME, 'Documents/tsvm/reference_materials')
SUITE = os.environ.get('OPENMPT_TESTS') or os.path.join(REF, 'openmpt-tests')
WAREHOUSE = '/media/torvald/Warehouse/_tmp_microtone-openmpt-suite'
WORK = os.environ.get('OPENMPT_WORK') or (WAREHOUSE if os.path.isdir(os.path.dirname(WAREHOUSE)) else tempfile.gettempdir())
OUT = os.path.join(SUITE, 'originals')
RATE, BLOCK, LEAD, TAIL = 48000, 4800, 0.5, 1.5

IT, FT2, ST3, PT = (os.path.join(REF, d) for d in ('sop/DOSBOXDIR/IT', 'fasttracker_2.09', 'screamtracker_3.21', 'protracker_1/2.3d'))
WIDTH = 1 / 8                   # of a hard side's signal, the other side's share
# Samples of FS-UAE's to an Amiga's second. It makes 48000 for 50 pictures, and ProTracker's screen, of 312 lines and not
# 312.5, has 50.08 in a second: pitch and rows both came 2.758 cents fast (a held note and clicks, 2026-12-30).
UAE_RATE = 47924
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
    'pt23d': dict(format='mod', name='ProTracker 2.3D', exe=f'{PT}/PT2.3D', files=[f'{PT}/PT2.3D', f'{PT}/PT.CONFIG-00']),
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


class Hands:
    """Keys and a mouse for the one window of the X display `name`."""

    def __init__(self, name):
        self.x, self.t = ctypes.CDLL('libX11.so.6'), ctypes.CDLL('libXtst.so.6')
        self.x.XOpenDisplay.restype = ctypes.c_void_p
        self.d = ctypes.c_void_p(self.x.XOpenDisplay(name.encode()))
        self.x.XStringToKeysym.restype = self.x.XDefaultRootWindow.restype = ctypes.c_ulong

    def _do(self, event, *args, wait):
        getattr(self.t, event)(self.d, *args, ctypes.c_ulong(0))
        self.x.XFlush(self.d)
        time.sleep(wait)

    def focus(self):
        """There is no window manager to give a window the keys. (One that is not shown yet would be an X error, and the end.)"""
        self.x.XSetErrorHandler(QUIET)
        one, two, all_, n = ctypes.c_ulong(), ctypes.c_ulong(), ctypes.POINTER(ctypes.c_ulong)(), ctypes.c_uint()
        self.x.XQueryTree(self.d, ctypes.c_ulong(self.x.XDefaultRootWindow(self.d)), ctypes.byref(one), ctypes.byref(two), ctypes.byref(all_), ctypes.byref(n))
        for i in range(n.value):
            self.x.XSetInputFocus(self.d, ctypes.c_ulong(all_[i]), 1, ctypes.c_ulong(0))
        self.x.XSync(self.d, 0)

    def key(self, name):
        code = self.x.XKeysymToKeycode(self.d, ctypes.c_ulong(self.x.XStringToKeysym(name.encode())))
        for down in (1, 0):
            self._do('XTestFakeKeyEvent', code, down, wait=0.08)

    def click(self, x, y):
        """At a place of the Amiga's screen, from its corner: one count of the mouse is one of its pixels."""
        for dx, dy in ((-8, -8),) * 60 + ((8, 0),) * (x // 8) + ((x % 8, 0),) + ((0, 8),) * (y // 8) + ((0, y % 8),):
            self._do('XTestFakeRelativeMotionEvent', dx, dy, wait=0.012)
        time.sleep(0.1)
        for down in (1, 0):
            self._do('XTestFakeButtonEvent', 1, down, wait=0.12)


QUIET = ctypes.CFUNCTYPE(ctypes.c_int, ctypes.c_void_p, ctypes.c_void_p)(lambda *_: 0)


class ProTracker:
    """PT2.3D's variables in the memory of FS-UAE, process `pid`, a child of ours. The offsets are in the program's
    second hunk (flowfuzz.py PT, amiga_hunks); CODE is a run of it that holds no address, and where it stands."""
    CODE, AT = bytes.fromhex('2aae0004660e42ae000a70013b4000043d40000e302e00103b400006'), 0x13D2E
    SONG, SAMPLES, MODE = 0x15844, 0x15848, 0x15726
    NAMED = 0x540             # an instruction's operand: the address of SONG, as the Amiga has it

    def __init__(self, pid):
        self.mem, self.at = os.open(f'/proc/{pid}/mem', os.O_RDONLY), None
        for line in open(f'/proc/{pid}/maps'):
            a, b = (int(x, 16) for x in line.split()[0].split('-'))
            if 'rw' in line.split()[1] and 1 << 19 <= b - a <= 1 << 28:
                with contextlib.suppress(OSError):
                    k = os.pread(self.mem, b - a, a).find(self.CODE)
                    if k >= 0:
                        self.at = a + k - self.AT
                        self.zero = self.at + self.SONG - int.from_bytes(self.read(self.NAMED, 4), 'big')     # the Amiga's address 0
                        return

    def read(self, offset, n):
        return os.pread(self.mem, n, self.at + offset)

    def at_pointer(self, offset, n):
        return os.pread(self.mem, n, self.zero + int.from_bytes(self.read(offset, 4), 'big'))

    def holds(self, module):
        """Whether the module is loaded: its patterns, and the end of its last sample."""
        n = 1084 + 1024 * (1 + max(module[952:1080]))
        sizes = [2 * int.from_bytes(module[42 + 30 * i:44 + 30 * i], 'big') for i in range(31)]
        last = max((i for i in range(31) if sizes[i] > 2), default=None)
        if self.at_pointer(self.SONG, n)[1084:] != module[1084:n]:
            return False
        end = n + sum(sizes)
        return last is None or end > len(module) or self.at_pointer(self.SAMPLES + 4 * last, sizes[last])[2:] == module[end - sum(sizes[last:]):][2:sizes[last]]

    def plays(self):
        return self.read(self.MODE, 4) == b'patp'


TAP = r"""
#define _GNU_SOURCE
#include <dlfcn.h>
#include <stdio.h>
#include <stdlib.h>
/* FS-UAE's sound, 16-bit stereo, on its way into OpenAL. (Its other stream, of 44100 Hz, is the CD's.) */
void alBufferData(unsigned buffer, int format, const void *data, int size, int rate)
{
    static void (*next)(unsigned, int, const void *, int, int);
    static FILE *to;
    if (!next) next = dlsym(RTLD_NEXT, "alBufferData"), to = fopen(getenv("TAP"), "wb");
    if (format == 0x1103 && rate == 48000) fwrite(data, 1, size, to), fflush(to);
    next(buffer, format, data, size, rate);
}
"""


def build_tap():
    so = os.path.join(WORK, 'fs-uae-tap.so')
    if not os.path.exists(so):
        subprocess.run(['gcc', '-shared', '-fPIC', '-O2', '-x', 'c', '-', '-o', so], input=TAP.encode(), check=True)
    return so


def until(what, seconds, every=0.05):
    """`what()` as soon as it is true, or what it is after `seconds`."""
    t0 = time.time()
    while not (is_ := what()) and time.time() - t0 < seconds:
        time.sleep(every)
    return is_


def record_amiga(song, p, seconds, work):
    """As `record`, by ProTracker in FS-UAE."""
    module, raw = open(song, 'rb').read(), f'{work}/out.raw'
    for d in ('home', 'pt/S', 'mods'):
        os.makedirs(f'{work}/{d}')
    for f in p['files']:
        shutil.copy(f, f'{work}/pt/')
    open(f'{work}/pt/S/Startup-Sequence', 'w').write('PT2.3D\n')
    open(f'{work}/mods/mod.t', 'wb').write(module)
    # MAZ2: is the modules' path in PT.CONFIG-00, as it came
    open(f'{work}/a.fs-uae', 'w').write(
        f'[config]\nbase_dir={work}/home\namiga_model=A1200\nkickstart_file=internal\nhard_drive_0={work}/pt\nhard_drive_0_label=PT\n'
        f'hard_drive_0_priority=1\nhard_drive_1={work}/mods\nhard_drive_1_label=MAZ2\nhard_drive_1_priority=-128\nfloppy_drive_volume=0\n'
        f'fullscreen=0\nwindow_width=752\nwindow_height=572\nvideo_sync=0\naudio_frequency={RATE}\nstereo_separation=100\n'
        'joystick_port_0=mouse\njoystick_port_1=none\ninitial_input_grab=1\n')
    said, tell, uae = False, os.pipe(), None
    x = subprocess.Popen(['Xvfb', '-displayfd', str(tell[1]), '-screen', '0', '760x580x24'], pass_fds=[tell[1]], stderr=subprocess.DEVNULL)
    try:
        os.close(tell[1])
        display = ':' + os.read(tell[0], 16).decode().strip()
        env = dict(quiet_env(f'{work}/home', ''), DISPLAY=display, SDL_VIDEODRIVER='x11', ALSOFT_DRIVERS='null', LP_NUM_THREADS='2', LD_PRELOAD=build_tap(), TAP=raw)
        with open(f'{work}/log.txt', 'w') as log:
            uae = subprocess.Popen(['fs-uae', f'{work}/a.fs-uae'], env=env, stdout=log, stderr=subprocess.STDOUT, cwd=work)
        pt = until(lambda: (lambda s: s if s.at else os.close(s.mem))(ProTracker(uae.pid)), 30, 0.3)
        time.sleep(2.5)                                     # it draws its screen
        hands = Hands(display)
        hands.focus()
        for _ in range(4):                                  # a click can come before it listens
            hands.key('Escape')                             # back to the main screen
            for place, wait in (((212, 39), 0.8), ((198, 6), 1.5), ((60, 48), 0)):       # Disk Op., Load Module, the file
                hands.click(*place)
                time.sleep(wait)
            if until(lambda: pt.holds(module), 5):
                break
        else:
            raise RuntimeError('ProTracker did not load it')
        time.sleep(1)
        hands.key('Alt_R')
        said = until(pt.plays, 3, 0.001)
        begun = os.path.getsize(raw)
        until(lambda: os.path.getsize(raw) >= begun + (seconds + TAIL) * RATE * 4 or uae.poll() is not None, seconds + TAIL + 20)
    finally:
        for child in (uae, x):
            if child:
                child.kill(), child.wait()
        os.close(tell[0])
    with open(raw, 'rb') as f:
        f.seek(max(0, begun // 4 - int(LEAD * RATE)) * 4)
        pcm = f.read(int((LEAD + seconds + TAIL) * RATE) * 4)
    near, far = 1 - WIDTH, WIDTH
    out = subprocess.run(['ffmpeg', '-v', 'error', '-f', 's16le', '-ar', str(UAE_RATE), '-ac', '2', '-i', '-', '-af',
                          f'pan=stereo|c0={near}*c0+{far}*c1|c1={far}*c0+{near}*c1', '-ar', str(RATE), '-f', 'f32le', '-'],
                         input=pcm, capture_output=True, check=True).stdout
    return array.array('f', out), said


def record(song, key, seconds):
    """`song` played by program `key` for `seconds`: (float samples from LEAD before its start, whether it said so)."""
    p = PROGRAMS[key]
    work = tempfile.mkdtemp(prefix=f'orig-{key}-', dir=WORK)
    home, raw = f'{work}/home', f'{work}/out.raw'
    try:
        if p['format'] == 'mod':
            return record_amiga(song, p, seconds, work)
        os.makedirs(home)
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
        said, end = None, p['start'] + seconds + TAIL
        with open(f'{work}/log.txt', 'w') as log:
            dos = subprocess.Popen(cmd, env=quiet_env(home, raw), stdout=log, stderr=subprocess.STDOUT, cwd=work)
        t0 = time.time()
        try:
            if p.get('playing'):
                time.sleep(p['start'] + 0.7)
                said = screen_says(dos.pid, p['playing'])
            while time.time() - t0 < end + 20 and dos.poll() is None:
                have = os.path.getsize(raw) if os.path.exists(raw) else 0
                if have >= end * RATE * 8:
                    break
                time.sleep(0.05)
        finally:
            dos.kill(), dos.wait()
        a = array.array('f')
        with open(raw, 'rb') as f:
            f.seek(int(max(0.0, p['start'] - LEAD) * RATE) * 2 * a.itemsize)
            a.frombytes(f.read(int((end - max(0.0, p['start'] - LEAD)) * RATE) * 2 * a.itemsize))
        return a, said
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

    if any(f == 'mod' for f, *_ in jobs):
        build_tap()                     # once, not in every thread

    def one(job):
        f, name, key = job
        song = f'{SUITE}/{f}/{name}'
        secs = length(song) + 1.0
        samples, said = record(song, key, secs)
        save(samples, f'{OUT}/{f}/{name}.{key}.flac')
        exe = hashlib.sha256(open(PROGRAMS[key]['exe'], 'rb').read()).hexdigest()[:16]
        peak = max(max(samples), -min(samples)) if samples else 0.0
        return dict(program=PROGRAMS[key]['name'], sha256=exe, song=hashlib.sha256(open(song, 'rb').read()).hexdigest()[:16],
                    lead=LEAD, seconds=round(len(samples) / 2 / RATE, 2),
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
