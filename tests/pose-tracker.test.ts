import assert from "node:assert/strict";
import { test } from "node:test";
import { PoseTracker, poseWorkers, splitFrames } from "../lib/tracking/pose-tracker.ts";

test("split shares cover every frame once, in order", () => {
  for (const [n, k] of [[1, 1], [97, 3], [240, 4], [181, 2]]) {
    const parts = splitFrames(n, k);
    assert.deepEqual(parts.flatMap((p) => Array.from({ length: p.to - p.from }, (_, i) => p.from + i)), Array.from({ length: n }, (_, i) => i));
  }
});

test("worker count respects cores, memory, phones and short videos", () => {
  assert.equal(poseWorkers(5000, 8, false), 3);
  assert.equal(poseWorkers(5000, 16, false), 4);
  assert.equal(poseWorkers(5000, 8, true), 2);
  assert.equal(poseWorkers(5000, 8, true, 2), 1);
  assert.equal(poseWorkers(5000, 2, false), 1);
  assert.equal(poseWorkers(50, 16, false), 1);
});

/** One person whose bowling arm lifts, peaks at t=1 and whips down. */
function person(t: number, x = .5): number[] {
  const a = t < 1 ? Math.PI / 2 - Math.PI * Math.min(1, t) : -Math.PI / 2 + 7 * (t - 1);
  const wx = x + .15 * Math.cos(Math.min(a, Math.PI / 2)), wy = .4 + .15 * Math.sin(Math.min(a, Math.PI / 2));
  const j = [[x, .4], [x + .05, .4], [(x + wx) / 2, (.4 + wy) / 2], [x + .05, .5], [wx, wy], [x + .05, .6], [x, .6], [x + .05, .6]];
  return j.flatMap(([u, v]) => [u, v, 1]);
}

test("the tracker finds an arm whip and keeps one identity", () => {
  const tracker = new PoseTracker(1);
  for (let k = 0; k <= 24; k++) tracker.add(k / 12, person(k / 12));
  const whips = tracker.events.filter((e) => e.kind === "arm-whip");
  assert.equal(whips.length, 1);
  assert.ok(Math.abs(whips[0].t - 1) < .1, `t ${whips[0].t}`);
  assert.equal(tracker.withPose, 25);
  assert.equal(new Set(tracker.events.map((e) => e.id)).size, 1);
});

test("a frame repeated where two shares meet is counted once", () => {
  const tracker = new PoseTracker(1);
  tracker.add(0, []); tracker.add(.1, person(.1)); tracker.add(.1, person(.1)); tracker.add(.2, []);
  assert.deepEqual(tracker.observed, [0, .1, .2]);
  assert.equal(tracker.withPose, 1);
});
