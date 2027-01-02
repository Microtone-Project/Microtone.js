// DocSync — mirrors document edits into the worklet's playback copy, with the
// exact strategy taut.js proved out against the TSVM device:
//   cues     → eager  (uploadCue on every edit)
//   scalars  → eager  (setBPM / setTickRate / volumes / flags)
//   patterns → lazy   (dirty set, bulk-flushed right before playback starts)
// A full document (re)load pushes everything (audio-system.loadDocument).

export class DocSync {
  constructor(audio, doc, songIndex = 0) {
    this.audio = audio;
    this.doc = doc;
    this.songIndex = songIndex;
    this.dirtyPatterns = new Set();
  }

  /** Push the whole current song to the worklet (load / song switch). */
  loadAll() {
    this.dirtyPatterns.clear();
    this.audio.loadDocument(
      { // adapt Document → the parsed shape loadDocument expects
        is64Channel: this.doc.is64Channel,
        // The cell layout has to reach the engine before the patterns do.
        fmtVer: this.doc.fmtVer,
        sampleInstImage: this.doc.sampleInstImage,
        songs: this.doc.songs.map((s, i) => i === this.songIndex ? {
          bpm: s.bpm, tickRate: s.tickRate, globalFlags: s.globalFlags,
          globalVolume: s.globalVolume, mixingVolume: s.mixingVolume,
          tuningBaseNote: s.tuningBaseNote, tuningFreq: s.tuningFreq,
          surroundModel: s.surroundModel,
          mastering: this.doc.mastering(this.songIndex),
          patterns: s.patterns.map((_, p) => this.doc.patternBytes(this.songIndex, p)),
          cues: s.cues,
        } : null),
        ixmp: this.doc.ixmp,
        imix: this.doc.imixBlocks(),
        lyrics: this.doc.lyricEntries(),
        pitchExt: this.doc.pitchExt(),
        loops: this.doc.loops(),
        releases: this.doc.releasesForEngine(),
        instMods: this.doc.instModsForEngine(),
        articulations: this.doc.articulationsPayload(),
      },
      this.songIndex,
    );
  }

  /** Route an op's dirty tags to the device-sync strategy. */
  onDirty(tags) {
    for (const tag of tags) {
      if (tag.song !== undefined && tag.song !== this.songIndex) continue;
      switch (tag.kind) {
        case "pattern":
          this.dirtyPatterns.add(tag.pat);
          break;
        case "cue":
          this.audio.uploadCue(tag.cue, this.doc.cueBytes(this.songIndex, tag.cue));
          break;
        case "format":
          // The cell layout changed under the whole project (v2 → v3): the
          // worklet must be told before it reads another pattern byte, so this
          // is a full reload rather than a dirty set.
          this.loadAll();
          break;
        case "resync":
          // A structural pattern remap (cleanup / renumber, item 60) rewrote
          // every pattern index + cue word: re-push all patterns (lazily) + cues.
          this.resyncSong();
          break;
        case "scalar":
          this.pushScalar(tag.key);
          break;
        case "mastering":
          // Eager, like the scalars: the chain is part of how the song sounds,
          // so a control moved during playback has to be audible at once —
          // that is the whole point of having the meters on screen beside it.
          this.audio.setMastering(0, this.doc.mastering(this.songIndex));
          break;
        case "imix":
          // Eager, like the mastering chain: a control moved while the song
          // plays is heard at once. The engine keeps each surviving bus's
          // state, so pushing the whole set does not interrupt a tail.
          this.audio.setImix(this.doc.imixBlocks());
          break;
        case "inst":
          // Instruments sync eagerly — jam must always hear the current edit.
          this.audio.uploadInstrument(tag.slot, this.doc.instRecordBytes(tag.slot));
          // A record that now plays a sample with a loop list takes it (§9.23).
          if (this.doc.loopAnchorsNow().length > 0) this.audio.setLoops(this.doc.loops());
          break;
        case "lyrics":
          // Eager, like the instruments: the next note sings the edit. The
          // whole set goes, as IMix's does; an instrument whose record stopped
          // being a formant one drops out of it.
          this.audio.setLyrics(this.doc.lyricEntries());
          break;
        case "pitchExt":
          // Eager, like the instruments it extends (§9.18): the whole section
          // goes, and the engine checks every entry against its instrument.
          this.audio.setPitchExt(this.doc.pitchExt());
          break;
        case "section":
          // The release triggers (§9.22), and the names that guard them: a
          // rename re-guards an entry, or leaves one that no longer matches.
          if (tag.fourcc === "IRel" || tag.fourcc === "INam") this.audio.setReleases(this.doc.releasesForEngine());
          // What the instruments make of the lanes' controllers (§9.25), guarded likewise.
          if (tag.fourcc === "IMod" || tag.fourcc === "INam") this.audio.setInstMods(this.doc.instModsForEngine());
          // The project's articulations (§9.26).
          if (tag.fourcc === "PEfc") this.audio.setArticulations(this.doc.articulationsPayload());
          // The samples' loop lists (§9.23): the engine checks every entry.
          if (tag.fourcc === "ILup") this.audio.setLoops(this.doc.loops());
          break;
        case "releases":
          this.audio.setReleases(this.doc.releasesForEngine());
          break;
        case "ixmp": {
          // Ixmp patch edit (Advanced Edit): eagerly re-upload the slot's
          // patch blob — an empty blob clears the engine's patch state.
          const e = [...this.doc.ixmp].reverse()
            .find((x) => (x.instId & 0x3ff) === tag.slot);
          this.audio.uploadInstrumentPatches(tag.slot, e ? e.blob : new Uint8Array(0), e ? e.mode | 0 : 0);
          // Patches added, removed or reordered: their loop lists follow (§9.23).
          if (this.doc.loopAnchorsNow().length > 0) this.audio.setLoops(this.doc.loops());
          break;
        }
        case "bank":
          // Bank import/undo touches the sample pool + many inst records +
          // Ixmp patches at once: re-upload the whole image (which clears all
          // patch state in the engine) then every patch blob, mirroring the
          // loadDocument order.
          this.doc._rebuildInstRegion();
          if (this.doc.sampleInstImage) {
            this.audio.uploadSampleInstImage(this.doc.sampleInstImage);
            for (const e of this.doc.ixmp) {
              this.audio.uploadInstrumentPatches(e.instId, e.blob, e.mode | 0);
            }
          }
          // A bank import can bring chains with it (item 217), and lyrics (item 280).
          this.audio.setImix(this.doc.imixBlocks());
          this.audio.setLyrics(this.doc.lyricEntries());
          // …and pitch extensions (§9.18), which a renumber moves.
          this.audio.setPitchExt(this.doc.pitchExt());
          // …and release triggers (§9.22), which an import or a renumber moves.
          this.audio.setReleases(this.doc.releasesForEngine());
          // …and what they make of the lanes' controllers (§9.25);
          this.audio.setInstMods(this.doc.instModsForEngine());
          // …and loop lists (§9.23), likewise.
          this.audio.setLoops(this.doc.loops());
          break;
      }
    }
  }

  pushScalar(key) {
    const s = this.doc.songs[this.songIndex];
    switch (key) {
      case "bpm": this.audio.setBPM(0, s.bpm); break;
      case "tickRate": this.audio.setTickRate(0, s.tickRate); break;
      case "globalVolume": this.audio.setSongGlobalVolume(0, s.globalVolume); break;
      case "mixingVolume": this.audio.setSongMixingVolume(0, s.mixingVolume); break;
      case "globalFlags": this.audio.setTrackerMixerFlags(0, s.globalFlags); break;
      case "surroundModel": this.audio.setSurroundModel(0, s.surroundModel); break;
      // Either tuning field retunes the whole song (item 77): push the pair.
      case "tuningBaseNote":
      case "tuningFreq":
        this.audio.setTuning(0, s.tuningBaseNote, s.tuningFreq);
        break;
    }
  }

  /**
   * Re-push every pattern (lazily) + cue after a structural remap (item 60).
   *
   * A row delete (item 136.2) can make the cue list SHORTER, and the engine
   * keeps one persistent cueSheet — so this runs past the end of the new list,
   * up to the highest cue the engine has ever been given. cueBytes() serves the
   * all-empty image for those, which is what blanks them.
   *
   * The pattern list can shrink the same way — a remap drops the patterns
   * nothing plays any more, and the trailing ones go off the end of the list —
   * and the engine's pattern store is just as persistent. So the patterns run
   * up to the highest slot the engine has been given, and patternBytes()
   * serves the empty image past the end: a cue that later names one of those
   * numbers plays the blank pattern the editor shows, not the music the slot
   * held before (item 391).
   */
  resyncSong() {
    const s = this.doc.songs[this.songIndex];
    const pats = Math.max(s.patterns.length, this.audio.patternHighWater ?? 0);
    for (let p = 0; p < pats; p++) this.dirtyPatterns.add(p);
    const end = Math.max(s.cues.length, this.audio.cueHighWater ?? 0);
    for (let c = 0; c < end; c++) {
      this.audio.uploadCue(c, this.doc.cueBytes(this.songIndex, c));
    }
  }

  /** Flush lazily-dirty patterns; call right before starting playback. */
  flushPatterns() {
    for (const pat of this.dirtyPatterns) {
      this.audio.uploadPattern(pat, this.doc.patternBytes(this.songIndex, pat));
    }
    this.dirtyPatterns.clear();
  }
}
