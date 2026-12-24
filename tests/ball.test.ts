import assert from "node:assert/strict";
import { test } from "node:test";
import { LANDMARKS, PITCH_M, ballRadiusPx, calibrate, landmark, lookAt, phoneFocalPx, pointOnRay, project } from "../lib/ball/camera.ts";
import { fitDelivery, type Observation } from "../lib/ball/fit.ts";
import { simulate, type Flight } from "../lib/ball/physics.ts";
import { toRecord } from "../lib/ball/record.ts";

const W = 1920, H = 1080;
const cam = lookAt([0, 1.6, -3], [0, 0.3, PITCH_M], phoneFocalPx(W, H), W, H);
const flight: Flight = { t0: 0, X0: [0.3, 2.1, 1.2], V0: [-0.4, -2.5, 37], swing: 0.8, restitution: 0.5, grip: 0.85, deviation: 0.2 };

function sightings(noise = 0, seed = 3): Observation[] {
  const path = simulate(flight), out: Observation[] = [];
  let s = seed;
  const g = () => { const a = ((s = (s * 16807) % 2147483647) / 2147483647) || 1e-9, b = (s = (s * 16807) % 2147483647) / 2147483647; return Math.sqrt(-2 * Math.log(a)) * Math.cos(2 * Math.PI * b); };
  for (let t = 0.05; ; t += 1 / 120) {
    const X = path.at(t);
    if (X[2] > 18.6) break;
    const p = project(cam, X);
    out.push({ t, u: p.u + noise * g(), v: p.v + noise * g(), r: ballRadiusPx(cam, X) });
  }
  return out;
}

test("projection and back-projection agree", () => {
  const X: [number, number, number] = [0.5, 1.2, 12];
  const p = project(cam, X);
  const d = Math.hypot(X[0] - cam.C[0], X[1] - cam.C[1], X[2] - cam.C[2]);
  const Y = pointOnRay(cam, p.u, p.v, d);
  for (let i = 0; i < 3; i++) assert.ok(Math.abs(X[i] - Y[i]) < 1e-9);
});

test("the flight model bounces once and reaches the stumps", () => {
  const path = simulate(flight);
  assert.ok(path.bounce && path.atStumps);
  assert.ok(Math.abs(PITCH_M - path.bounce.X[2] - 2.95) < 0.05, `length ${PITCH_M - path.bounce.X[2]}`);
  assert.ok(path.atStumps.t > path.bounce.t);
});

test("a flight starting below ball height bounces at once, not in the past", () => {
  for (const vy of [-2, -0.05, 0.0098, 0.00981]) {
    const path = simulate({ ...flight, X0: [0, 0.03, 1], V0: [0, vy, 30] }, 0.5, 0.002);
    assert.ok(path.bounce && path.bounce.t >= 0 && path.bounce.t <= 0.002, `vy ${vy}: bounce at ${path.bounce?.t}`);
  }
});

test("calibration recovers the camera from tapped stumps and creases", () => {
  const taps = LANDMARKS.map((name) => ({ name, p: project(cam, landmark(name)) }))
    .filter(({ p }) => p.depth > 0 && p.u > 0 && p.u < W && p.v > 0 && p.v < H)
    .map(({ name, p }) => ({ name, u: p.u, v: p.v }));
  const cal = calibrate(taps, W, H, 2);
  assert.ok(cal.ok, cal.reason);
  for (let i = 0; i < 3; i++) assert.ok(Math.abs(cal.camera.C[i] - cam.C[i]) < 0.02, `C${i} ${cal.camera.C[i]}`);
  assert.ok(Math.abs(cal.camera.f - cam.f) / cam.f < 0.01);
  assert.ok(Number.isFinite(cal.sigma.position[2]) && cal.sigma.position[2] < 1);
});

test("calibration refuses too few points", () => {
  assert.equal(calibrate([{ name: "farStumpsBase", u: 960, v: 600 }], W, H).ok, false);
});

test("the fit recovers a clean delivery and is honest about noise", () => {
  const r = fitDelivery(sightings(), cam, { sigmaPx: 1 });
  assert.ok(r.ok, r.reason);
  const path = simulate(flight);
  assert.ok(Math.abs(r.lengthM.value - (PITCH_M - path.bounce!.X[2])) < 0.05);
  assert.ok(Math.abs(r.lineM.value - path.bounce!.X[0]) < 0.02);
  assert.ok(r.speedKmh.reliable && Math.abs(r.speedKmh.value - 132.3) < 1.5, `speed ${r.speedKmh.value}`);
  const noisy = fitDelivery(sightings(3), cam, { sigmaPx: 3 });
  assert.ok(noisy.ok);
  assert.ok(noisy.lengthM.sigma > r.lengthM.sigma, "more noise must widen the error bars");
});

test("the fit refuses too few sightings and an object that does not fly like a ball", () => {
  assert.equal(fitDelivery(sightings().slice(0, 4), cam).ok, false);
  const zigzag = sightings().map((o, i) => ({ ...o, u: o.u + (i % 2 ? 40 : -40) }));
  assert.equal(fitDelivery(zigzag, cam, { sigmaPx: 1 }).ok, false);
});

test("delivery records carry uncertainty and the world frame", () => {
  const obs = sightings();
  const r = fitDelivery(obs, cam, { sigmaPx: 1 });
  const path = simulate(r.flight);
  const rec = toRecord(r, cam, obs, { id: "t1", samples: [0, 0.1, 0.2].map((t) => ({ t, p: path.at(t) })) });
  assert.equal(rec.format, "flipper.delivery");
  assert.equal(rec.version, 1);
  assert.equal(rec.validated, false);
  assert.ok(rec.metrics.length.sigma > 0);
  assert.deepEqual(JSON.parse(JSON.stringify(rec)).setup.pitchM, PITCH_M);
});
