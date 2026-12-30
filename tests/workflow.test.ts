import assert from "node:assert/strict";
import { test } from "node:test";
import { fastMemoryLimit, planExport } from "../lib/video/export-plan.ts";
import { selectSounds, type Sound } from "../lib/tracking/hits.ts";
import { track, defaultTrackOptions, type Candidate } from "../lib/tracking/core.ts";
import { analyzeFrames } from "../lib/tracking/analyze.ts";

test("large original recordings recommend a single bounded-size compact export", () => {
  const plan = planExport(7.5e9, 1800, 300, 100, "auto", true);
  assert.equal(plan.precise, true);
  assert.equal(plan.fits, true);
  assert.ok(plan.estimatedBytes < 90e6);
});
test("all reels use exact encoding instead of keyframe copying", () => {
  assert.equal(planExport(100e6, 300, 20, 8, "auto", false).precise, true);
});
test("oversized single-file exports are rejected rather than creating surprise parts", () => {
  assert.equal(planExport(7.5e9, 1800, 1200, 400, "compact", true).fits, false);
  assert.equal(planExport(7.5e9, 1800, 1200, 400, "original", true).fits, false);
});
test("a 20-minute session's original-quality reel is allowed by default where there is no save dialog", () => {
  // 160 clips of 3 s plus up to 1 s of lead-in each: iPhone HEVC at 8 Mbit/s, Android H.264 at 13 Mbit/s.
  assert.ok(160 * 4 * 1e6 <= fastMemoryLimit(false, true));
  assert.ok(160 * 4 * 1.66e6 <= fastMemoryLimit(false, false));
  assert.ok(fastMemoryLimit(true, false) >= 100e6);
});
test("a phone's own encoder may make a longer 720p reel than the software engine", () => {
  assert.equal(planExport(2e9, 1200, 489, 163, "compact", true).fits, false);
  assert.equal(planExport(2e9, 1200, 489, 163, "compact", true, true).fits, true);
});
test("noisy-hall filtering preserves strong impacts while rejecting weak rises and speech", () => {
  const sounds: Sound[] = [
    { t: 1, levelDb: -10, riseDb: 30, z: 90, voice: .1, voiceBefore: .1 },
    { t: 4, levelDb: -20, riseDb: 11, z: 90, voice: .1, voiceBefore: .1 },
    { t: 7, levelDb: -10, riseDb: 30, z: 90, voice: .9, voiceBefore: .1 },
  ];
  assert.deepEqual(selectSounds(sounds).map((s) => s.t), [1, 4]);
  assert.deepEqual(selectSounds(sounds, true).map((s) => s.t), [1]);
});
test("tracking follows elapsed time when video frames are unevenly spaced", () => {
  const times = [0, .02, .04, .10, .12, .14, .20, .22];
  const cands: Candidate[][] = times.map((t) => [{ x: 10 + t * 180, y: 30 + t * 120, area: 12, bw: 4, bh: 4 }]);
  const pts = track(cands, times, defaultTrackOptions(200, 200));
  assert.equal(pts.length, times.length);
});
test("tracking rejects malformed frame timing instead of producing invalid measurements", () => {
  assert.throws(() => analyzeFrames([], [], null), /three frames/);
});
