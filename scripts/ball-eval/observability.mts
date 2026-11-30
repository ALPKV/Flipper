/**
 * Controlled experiment: which single-camera placements and frame rates let the physics fit
 * recover speed, length, line, swing and stump intersection — and are its error bars honest?
 * Synthetic: exact ground truth, an ASSUMED detector noise model (σ 1 px centroid at 1920 px,
 * radius ±15 %), tap noise σ 2 px on pitch landmarks, no motion blur, no tracker failures.
 * It measures geometry + physics observability, NOT real-world accuracy.
 * Run: node --experimental-strip-types scripts/ball-eval/observability.mts [trials]
 */
import { writeFileSync } from "node:fs";
import { LANDMARKS, PITCH_M, ballRadiusPx, calibrate, landmark, lookAt, phoneFocalPx, project, type Camera, type Vec3 } from "../../lib/ball/camera.ts";
import { simulate, type Flight } from "../../lib/ball/physics.ts";
import { fitDelivery, type Observation } from "../../lib/ball/fit.ts";

const W = 1920, H = 1080, F = phoneFocalPx(W, H);
const CAMERAS: Record<string, Camera> = {
  "behind bowler, 1.6 m": lookAt([0, 1.6, -3], [0, 0.3, PITCH_M], F, W, H),
  "behind bowler, 3.5 m": lookAt([0, 3.5, -5], [0, 0, PITCH_M - 3], F, W, H),
  "side-on, 15 m": lookAt([-15, 1.5, 11], [0, 0.6, 11], F, W, H),
  "behind batter, 3 m": lookAt([0, 3, PITCH_M + 4.5], [0, 0.3, 6], F, W, H),
};
const FPS = [30, 60, 120, 240];
const TYPES = { fast: { speed: [36, 41], vy: [-4.5, -1.5], dev: 0.15, swing: 1.5 }, medium: { speed: [30, 34], vy: [-3.5, -0.5], dev: 0.3, swing: 1 }, spin: { speed: [20, 24], vy: [-1, 2.5], dev: 0.8, swing: 0.6 } };
const trials = Number(process.argv[2] ?? 8);
// Stress settings: NOISE=px centroid σ at 1920 px, NORADIUS=1 drops the size cue, CAMS/FPSLIST filter, OUT=result name.
const NOISE = Number(process.env.NOISE ?? 1), NORADIUS = process.env.NORADIUS === "1";
const CAMFILTER = process.env.CAMS ?? "", FPSLIST = process.env.FPSLIST ? process.env.FPSLIST.split(",").map(Number) : null;

let seed = 12345;
const rnd = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
const gauss = () => Math.sqrt(-2 * Math.log(rnd() || 1e-9)) * Math.cos(2 * Math.PI * rnd());
const U = (a: number, b: number) => a + (b - a) * rnd();

function delivery(type: keyof typeof TYPES): { f: Flight; path: ReturnType<typeof simulate> } {
  const T = TYPES[type];
  for (;;) {
    const X0: Vec3 = [U(-0.45, 0.45), U(1.9, 2.3), U(0.8, 1.8)], s = U(T.speed[0], T.speed[1]);
    const vx = U(-0.04, 0.04) * s, vy = U(T.vy[0], T.vy[1]);
    const f: Flight = { t0: 0, X0, V0: [vx, vy, Math.sqrt(s * s - vx * vx - vy * vy)], swing: gauss() * T.swing, restitution: U(0.4, 0.6), grip: U(0.75, 0.92), deviation: gauss() * T.dev };
    const path = simulate(f);
    const len = path.bounce ? PITCH_M - path.bounce.X[2] : -1;
    if (len >= 1 && len <= 10 && path.atStumps && Math.abs(path.atStumps.X[0]) < 1) return { f, path };
  }
}

function observe(cam: Camera, name: string, path: ReturnType<typeof simulate>, fps: number): Observation[] {
  const out: Observation[] = [], scale = cam.w / 1920, phase = rnd() / fps;
  for (let t = phase; t < path.tEnd; t += 1 / fps) {
    const X = path.at(t);
    if (X[2] > 18.6) break;                                     // bat / batter
    if (name.startsWith("behind bowler") && t < 0.05) continue;  // bowler's arm and body
    if (name.startsWith("behind batter") && X[2] > 17.5) continue; // batter in the way
    const p = project(cam, X), r = ballRadiusPx(cam, X);
    if (p.depth <= 0 || p.u < 0 || p.v < 0 || p.u > cam.w || p.v > cam.h || r < 0.7) continue;
    if (rnd() < 0.1) continue;                                   // 10 % missed detections
    out.push({ t, u: p.u + NOISE * gauss() * scale, v: p.v + NOISE * gauss() * scale, r: !NORADIUS && r >= 1.5 ? r * (1 + 0.15 * gauss()) : undefined });
  }
  return out;
}

function tapsFor(cam: Camera) {
  return LANDMARKS.map((name) => ({ name, p: project(cam, landmark(name)) }))
    .filter(({ p }) => p.depth > 0 && p.u > 0 && p.v > 0 && p.u < cam.w && p.v < cam.h)
    .map(({ name, p }) => ({ name, u: p.u + 2 * gauss(), v: p.v + 2 * gauss() }));
}

type Row = Record<string, number | string>;
const rows: Row[] = [];
const keys = ["speedKmh", "lengthM", "lineM", "swingM", "stumpsX", "stumpsY"] as const;
const t0 = performance.now();
for (const [camName, cam] of Object.entries(CAMERAS).filter(([n]) => !CAMFILTER || CAMFILTER.split(",").some((c) => n.includes(c)))) for (const fps of FPSLIST ?? FPS) for (const type of Object.keys(TYPES) as (keyof typeof TYPES)[]) {
  const errs: Record<string, { e: number; s: number; rel: boolean }[]> = Object.fromEntries(keys.map((k) => [k, []]));
  let failed = 0, ms = 0, calFail = 0;
  for (let i = 0; i < trials; i++) {
    const { f, path } = delivery(type);
    const cal = calibrate(tapsFor(cam), W, H, 2);
    if (!cal.ok) { calFail++; continue; }
    const obs = observe(cam, camName, path, fps);
    const s = performance.now();
    const r = fitDelivery(obs, cal.camera, { sigmaPx: NOISE * (W / 1920), cameraCov: cal.cov, cameraSamples: 6, seed: i + 1 });
    ms += performance.now() - s;
    if (!r.ok) { failed++; continue; }
    const tf = obs[0].t, a = path.at(tf), b = path.at(tf + 1e-3);
    const truth: Record<string, number> = {
      speedKmh: 3.6 * Math.hypot(b[0] - a[0], b[1] - a[1], b[2] - a[2]) / 1e-3,
      lengthM: PITCH_M - path.bounce!.X[2], lineM: path.bounce!.X[0],
      swingM: 0.5 * f.swing * (path.bounce!.t - tf) ** 2 - 0 * tf,
      stumpsX: path.atStumps!.X[0], stumpsY: path.atStumps!.X[1],
    };
    // Swing truth measured from the first sighting, as the fit does.
    truth.swingM = 0.5 * f.swing * (path.bounce!.t - tf) ** 2;
    for (const k of keys) { const e = r[k]; errs[k].push({ e: Math.abs(e.value - truth[k]), s: e.sigma, rel: e.reliable }); }
  }
  const row: Row = { camera: camName, fps, type, n: trials, calFail, fitFail: failed, msPerFit: Math.round(ms / Math.max(1, trials - calFail)) };
  for (const k of keys) {
    const xs = errs[k].filter((x) => Number.isFinite(x.e));
    const med = (v: number[]) => (v.length ? [...v].sort((p, q) => p - q)[Math.floor(v.length / 2)] : NaN);
    const rel = xs.filter((x) => x.rel);
    row[`${k}.medErr`] = med(xs.map((x) => x.e));
    row[`${k}.reliable`] = xs.length ? rel.length / xs.length : 0;
    row[`${k}.medErrReliable`] = med(rel.map((x) => x.e));
    row[`${k}.within2σ`] = xs.length ? xs.filter((x) => x.e <= 2 * x.s).length / xs.length : NaN;
    // The dangerous case: shown as reliable, but more than 3σ away from the truth.
    row[`${k}.confidentlyWrong`] = xs.length ? xs.filter((x) => x.rel && x.e > 3 * x.s).length / xs.length : NaN;
  }
  rows.push(row);
  console.log(`${camName} | ${fps} fps | ${type} | speed ${(+row["speedKmh.medErr"]).toFixed(1)} km/h (rel ${(+row["speedKmh.reliable"] * 100).toFixed(0)}%) | length ${(+row["lengthM.medErr"]).toFixed(2)} m | line ${(100 * +row["lineM.medErr"]).toFixed(1)} cm | stumpsX ${(100 * +row["stumpsX.medErr"]).toFixed(1)} cm | 2σ cover speed ${(+row["speedKmh.within2σ"] * 100).toFixed(0)}% | wrong-but-confident speed ${(+row["speedKmh.confidentlyWrong"] * 100).toFixed(0)}% length ${(+row["lengthM.confidentlyWrong"] * 100).toFixed(0)}% | ${row.msPerFit} ms | fails ${calFail}/${failed}`);
}
writeFileSync(new URL(`./results/${process.env.OUT ?? "observability"}.json`, import.meta.url), JSON.stringify({ about: "Synthetic observability experiment, see header of observability.mts. NOT real-world accuracy.", trials, noisePx: NOISE, radiusCue: !NORADIUS, seconds: (performance.now() - t0) / 1000, rows }, null, 1));
console.log(`done in ${((performance.now() - t0) / 1000).toFixed(0)} s`);
