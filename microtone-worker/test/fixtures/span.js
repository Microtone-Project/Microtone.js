// A test's own clock. A render is a span of 1…TRACKER_CHUNK frames, and that
// constant is a CAPACITY, free to change (it has been 512, 128 and 512 again),
// so a test that counts ticks counts frames, never whole chunks: it renders
// SPAN frames at a time — `eng.renderFrames(0, SPAN, out)`.
//
// 128 divides the tick most of these tests run on: 640 frames, at 32 kHz and
// 125 BPM, are five spans exactly. The engine's audio does not depend on where
// a span ends (renderframes.test.js), so nothing is lost by it.
//
// After exactly one tick's frames the NEXT tick has already begun: its events
// and effects run at the boundary (engine spec §2.2). To read what a tick
// itself did, look a frame into it.

import { TRACKER_CHUNK } from "../../core/engine/constants.js";

export const SPAN = 128;

if (SPAN > TRACKER_CHUNK) throw new Error("a span is at most TRACKER_CHUNK frames");
