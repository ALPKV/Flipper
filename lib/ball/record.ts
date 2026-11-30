import { PITCH_M, type Camera } from "./camera.ts";
import type { Estimate, FitResult, Observation } from "./fit.ts";
import { DRAG_K } from "./physics.ts";

/**
 * Flipper delivery record, version 1: a self-contained, engine-neutral description of one
 * reconstructed delivery, meant for pitch maps, history, and later a Unity/Unreal simulator that
 * replays it (spawn the ball at `flight.release` with `flight.velocity`, integrate the same model
 * — see `model` — or simply follow `samples`).
 *
 * Conventions (fixed for all versions): SI units; right-handed world frame with origin on the
 * ground under the bowler's middle stump, +z down the pitch to the batter's stumps at
 * z = pitchM, +y up, +x to the bowler's right. Unity (left-handed, y up) can use (x, y, z)
 * as is with x negated, or mirror the scene; Unreal (z up, cm) maps (x, y, z) → (100z, 100x, 100y).
 *
 * Every measured number carries `sigma` (one standard deviation) and `reliable`; a consumer must
 * not present an unreliable value as a measurement.
 */
export type Measured = { value: number; sigma: number; reliable: boolean };

export type DeliveryRecordV1 = {
  format: "flipper.delivery";
  version: 1;
  id: string;
  createdAt: string;
  source: { video?: string; frameRate?: number; width: number; height: number; startTime: number };
  setup: { pitchM: number; camera: { position: [number, number, number]; yaw: number; pitch: number; roll: number; focalPx: number } };
  model: { name: "gravity+quadratic-drag+constant-swing+single-bounce"; gravity: 9.81; dragK: number; ballRadiusM: 0.036 };
  flight: {
    /** State at the first sighting (≈ release); time on the video clock. */
    release: { t: number; position: [number, number, number]; velocity: [number, number, number] };
    swingAccel: number; restitution: number; grip: number; deviation: number;
  };
  metrics: {
    speedKmh: Measured;
    length: Measured; // metres in front of the batter's stumps where it bounced
    line: Measured;   // metres right (+) / left (−) of middle stump at the bounce, bowler's view
    swing: Measured;  // sideways movement in the air before the bounce (m)
    deviation: Measured; // sideways speed change at the bounce (m/s)
    atStumps: { x: Measured; y: Measured; wouldHit: { value: boolean; probability: number; reliable: boolean } | null };
  };
  quality: { ok: boolean; reason?: string; reprojectionRmsPx: number; sightings: number };
  /** Ball centre every 10 ms along the fitted flight, for replay without a physics engine. */
  samples: { t: number; p: [number, number, number] }[];
  observations: Observation[];
  validated: false; // flips only when a measurement method is validated against a reference
};

const m = (e: Estimate): Measured => ({ value: e.value, sigma: e.sigma, reliable: e.reliable });

export function toRecord(fit: FitResult, cam: Camera, obs: Observation[], extra: { id: string; video?: string; frameRate?: number; samples: { t: number; p: [number, number, number] }[] }): DeliveryRecordV1 {
  const f = fit.flight;
  return {
    format: "flipper.delivery", version: 1, id: extra.id, createdAt: new Date().toISOString(),
    source: { video: extra.video, frameRate: extra.frameRate, width: cam.w, height: cam.h, startTime: f.t0 },
    setup: { pitchM: PITCH_M, camera: { position: cam.C, yaw: cam.yaw, pitch: cam.pitch, roll: cam.roll, focalPx: cam.f } },
    model: { name: "gravity+quadratic-drag+constant-swing+single-bounce", gravity: 9.81, dragK: f.drag ?? DRAG_K, ballRadiusM: 0.036 },
    flight: { release: { t: f.t0, position: f.X0, velocity: f.V0 }, swingAccel: f.swing, restitution: f.restitution, grip: f.grip, deviation: f.deviation },
    metrics: { speedKmh: m(fit.speedKmh), length: m(fit.lengthM), line: m(fit.lineM), swing: m(fit.swingM), deviation: m(fit.deviationMs), atStumps: { x: m(fit.stumpsX), y: m(fit.stumpsY), wouldHit: fit.wouldHit } },
    quality: { ok: fit.ok, reason: fit.reason, reprojectionRmsPx: fit.rmsPx, sightings: obs.length },
    samples: extra.samples, observations: obs, validated: false,
  };
}
