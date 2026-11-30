import { BALL_RADIUS_M, PITCH_M, STUMP_HEIGHT_M, STUMPS_WIDTH_M, ballRadiusPx, cameraFrom, cameraParams, pointOnRay, project,
  type Camera, type Vec3 } from "./camera.ts";
import { covariance, levenbergMarquardt, propagate } from "./lm.ts";
import { kmh, simulate, type Flight } from "./physics.ts";

/**
 * Physics-constrained 3D reconstruction of ONE delivery from a single calibrated camera.
 * The tracked 2D ball centres (and, when available, apparent radii) are explained by the flight
 * model in physics.ts; the fit's covariance plus re-fits under camera uncertainty give each
 * output an honest one-σ uncertainty. Quantities whose σ is too large are flagged unreliable,
 * never presented as measurements.
 */

export type Observation = { t: number; u: number; v: number; r?: number };
export type Estimate = { value: number; sigma: number; reliable: boolean; unit: string };

export type FitResult = {
  ok: boolean;
  reason?: string;
  flight: Flight;
  rmsPx: number;
  /** Speed at the first sighting (km/h). Close to, but not exactly, release speed. */
  speedKmh: Estimate;
  /** Bounce: distance in front of the batter's stumps (length) and sideways position (line). */
  lengthM: Estimate;
  lineM: Estimate;
  /** Sideways movement in the air before the bounce, and change of direction at the bounce. */
  swingM: Estimate;
  deviationMs: Estimate;
  /** Where the ball would pass the batter's stump plane, if unimpeded (experimental). */
  stumpsX: Estimate;
  stumpsY: Estimate;
  wouldHit: { value: boolean; probability: number; reliable: boolean } | null;
};

/** Limits on σ for a quantity to be shown as a measurement. */
export const RELIABLE_SIGMA = { speedKmh: 4, lengthM: 0.5, lineM: 0.1, swingM: 0.1, deviationMs: 0.4, stumpsM: 0.08 };

// Weak priors (mean, σ) keep parameters the data cannot see from running away; their σ is then
// reported as-is, so an unobserved quantity shows up as "unreliable" rather than as a prior value.
const PRIORS: [number, number][] = [[0, 3], [0.5, 0.25], [0.85, 0.15], [0, 1.5]];

const toFlight = (p: number[], t0: number): Flight => ({ t0, X0: [p[0], p[1], p[2]], V0: [p[3], p[4], p[5]], swing: p[6], restitution: p[7], grip: p[8], deviation: p[9] });

export type FitOptions = { sigmaPx?: number; cameraCov?: number[][] | null; cameraSamples?: number; seed?: number };

export function fitDelivery(obs: Observation[], camera: Camera, o: FitOptions = {}): FitResult {
  const sigmaPx = o.sigmaPx ?? 1.5;
  const pts = [...obs].sort((a, b) => a.t - b.t);
  const t0 = pts[0]?.t ?? 0, duration = (pts[pts.length - 1]?.t ?? 0) - t0 + 0.6;
  const residualsFor = (cam: Camera) => (p: number[]) => {
    const path = simulate(toFlight(p, t0), duration, 0.002);
    const r: number[] = [];
    for (const q of pts) {
      const X = path.at(q.t), pr = project(cam, X);
      if (pr.depth <= 0.2) { r.push(50, 50); if (q.r != null) r.push(50); continue; }
      r.push((pr.u - q.u) / sigmaPx, (pr.v - q.v) / sigmaPx);
      if (q.r != null) r.push((ballRadiusPx(cam, X) - q.r) / Math.max(0.35, 0.15 * q.r));
    }
    PRIORS.forEach(([m, s], i) => r.push((p[6 + i] - m) / s));
    return r;
  };
  const lower = [-4, 0.03, -3, -8, -15, 5, -15, 0.05, 0.3, -6], upper = [4, 3.2, PITCH_M, 8, 8, 50, 15, 0.95, 1, 6];
  const steps = [1e-3, 1e-3, 1e-3, 1e-3, 1e-3, 1e-3, 1e-3, 1e-4, 1e-4, 1e-3];
  const empty = (reason: string): FitResult => {
    const e = { value: NaN, sigma: Infinity, reliable: false, unit: "" };
    return { ok: false, reason, flight: toFlight([0, 2, 1, 0, 0, 30, 0, 0.5, 0.85, 0], t0), rmsPx: Infinity, speedKmh: e, lengthM: e, lineM: e, swingM: e, deviationMs: e, stumpsX: e, stumpsY: e, wouldHit: null };
  };
  if (pts.length < 6) return empty("Too few ball sightings to reconstruct the flight (need at least 6).");

  // Multi-start: put the first sighting at several depths along its viewing ray, aim at the batter.
  const f = residualsFor(camera);
  const first = pts[0], dt = pts[Math.min(3, pts.length - 1)].t - first.t;
  let best: ReturnType<typeof levenbergMarquardt> | null = null;
  const depths = first.r ? [BALL_RADIUS_M * camera.f / first.r, 0.7 * BALL_RADIUS_M * camera.f / first.r, 1.4 * BALL_RADIUS_M * camera.f / first.r] : [3, 6, 10, 15];
  for (const d of depths) for (const speed of [18, 28, 38]) {
    const X0 = pointOnRay(camera, first.u, first.v, Math.max(0.5, d));
    if (X0[1] < 0.05 || X0[1] > 3.2) continue;
    // Direction from the second-later sighting at a depth consistent with this speed.
    const later = pts[Math.min(3, pts.length - 1)];
    const guessDist = Math.hypot(X0[0] - camera.C[0], X0[1] - camera.C[1], X0[2] - camera.C[2]);
    const X1 = pointOnRay(camera, later.u, later.v, guessDist + speed * dt * Math.sign(PITCH_M / 2 - camera.C[2] || 1));
    const n = Math.hypot(X1[0] - X0[0], X1[1] - X0[1], X1[2] - X0[2]) || 1;
    let V: Vec3 = [((X1[0] - X0[0]) / n) * speed, ((X1[1] - X0[1]) / n) * speed, ((X1[2] - X0[2]) / n) * speed];
    if (V[2] < 3) V = [0, -2, speed];
    const p0 = [...X0, ...V, 0, 0.5, 0.85, 0];
    const r = levenbergMarquardt(f, p0, { maxIter: 40, steps, lower, upper });
    if (!best || r.cost < best.cost) best = r;
  }
  if (!best) return empty("Could not start the reconstruction from these sightings.");
  const p = best.p;
  const nObs = pts.reduce((n, q) => n + (q.r != null ? 3 : 2), 0);
  const rmsPx = Math.sqrt(best.residuals.slice(0, nObs).reduce((s, v) => s + v * v, 0) / nObs) * sigmaPx;
  const C = covariance(best.J, best.residuals);
  if (!C) return empty("The sightings do not determine the flight (singular fit).");

  // Derived quantities as functions of the parameters.
  const q = {
    speedKmh: (pp: number[]) => kmh([pp[3], pp[4], pp[5]]),
    path: (pp: number[]) => simulate(toFlight(pp, t0), duration + 0.6, 0.002),
  };
  const bounceOf = (pp: number[]) => q.path(pp).bounce;
  const stumpsOf = (pp: number[]) => q.path(pp).atStumps;
  const fns: Record<string, (pp: number[]) => number> = {
    speedKmh: q.speedKmh,
    lengthM: (pp) => { const b = bounceOf(pp); return b ? PITCH_M - b.X[2] : NaN; },
    lineM: (pp) => bounceOf(pp)?.X[0] ?? NaN,
    swingM: (pp) => { const b = bounceOf(pp); return b ? 0.5 * pp[6] * (b.t - t0) ** 2 : NaN; },
    deviationMs: (pp) => pp[9],
    stumpsX: (pp) => stumpsOf(pp)?.X[0] ?? NaN,
    stumpsY: (pp) => stumpsOf(pp)?.X[1] ?? NaN,
  };
  const value = Object.fromEntries(Object.entries(fns).map(([k, fn]) => [k, fn(p)]));
  const fitSigma = Object.fromEntries(Object.entries(fns).map(([k, fn]) => [k, Number.isFinite(value[k]) ? propagate(fn, p, C, steps) : Infinity]));

  // Camera uncertainty: re-fit under cameras drawn from the calibration covariance.
  const camSpread: Record<string, number[]> = Object.fromEntries(Object.keys(fns).map((k) => [k, []]));
  if (o.cameraCov && (o.cameraSamples ?? 10) > 0) {
    const L = cholesky(o.cameraCov), base = cameraParams(camera);
    let seed = o.seed ?? 1;
    const gauss = () => { const u1 = ((seed = (seed * 16807) % 2147483647) / 2147483647) || 1e-9, u2 = (seed = (seed * 16807) % 2147483647) / 2147483647; return Math.sqrt(-2 * Math.log(u1)) * Math.cos(2 * Math.PI * u2); };
    if (L) for (let s = 0; s < (o.cameraSamples ?? 10); s++) {
      const z = base.map(() => gauss());
      const cp = base.map((v, i) => v + L[i].reduce((acc, l, j) => acc + l * z[j], 0));
      const r = levenbergMarquardt(residualsFor(cameraFrom(cp, camera.w, camera.h)), p, { maxIter: 15, steps, lower, upper });
      for (const k of Object.keys(fns)) camSpread[k].push(fns[k](r.p));
    }
  }
  const est = (k: string, unit: string, limit: number): Estimate => {
    const xs = camSpread[k].filter(Number.isFinite);
    const camSd = xs.length > 2 ? Math.sqrt(xs.reduce((s, v) => s + (v - value[k]) ** 2, 0) / xs.length) : 0;
    const missing = camSpread[k].length > 0 && xs.length < camSpread[k].length * 0.8;
    const sigma = missing ? Infinity : Math.hypot(fitSigma[k], camSd);
    return { value: value[k], sigma, reliable: Number.isFinite(value[k]) && sigma <= limit, unit };
  };
  const stumpsX = est("stumpsX", "m", RELIABLE_SIGMA.stumpsM), stumpsY = est("stumpsY", "m", RELIABLE_SIGMA.stumpsM);
  let wouldHit: FitResult["wouldHit"] = null;
  if (Number.isFinite(stumpsX.value) && Number.isFinite(stumpsY.value)) {
    const halfW = STUMPS_WIDTH_M / 2 + BALL_RADIUS_M, top = STUMP_HEIGHT_M + BALL_RADIUS_M;
    const pIn = (m: number, s: number, lo: number, hi: number) => (s > 0 && Number.isFinite(s) ? phi((hi - m) / s) - phi((lo - m) / s) : (m >= lo && m <= hi ? 1 : 0));
    const prob = pIn(stumpsX.value, stumpsX.sigma, -halfW, halfW) * pIn(stumpsY.value, stumpsY.sigma, 0, top);
    wouldHit = { value: prob >= 0.5, probability: prob, reliable: stumpsX.reliable && stumpsY.reliable && (prob > 0.9 || prob < 0.1) };
  }
  const result: FitResult = {
    ok: true, flight: toFlight(p, t0), rmsPx,
    speedKmh: est("speedKmh", "km/h", RELIABLE_SIGMA.speedKmh),
    lengthM: est("lengthM", "m", RELIABLE_SIGMA.lengthM),
    lineM: est("lineM", "m", RELIABLE_SIGMA.lineM),
    swingM: est("swingM", "m", RELIABLE_SIGMA.swingM),
    deviationMs: est("deviationMs", "m/s", RELIABLE_SIGMA.deviationMs),
    stumpsX, stumpsY, wouldHit,
  };
  if (rmsPx > 3 * sigmaPx + 1) return { ...result, ok: false, reason: `The flight model does not explain the sightings (error ${rmsPx.toFixed(1)} px); the track may include a wrong object.` };
  return result;
}

function phi(x: number) { // standard normal CDF (Abramowitz–Stegun 7.1.26)
  const t = 1 / (1 + 0.3275911 * Math.abs(x) / Math.SQRT2);
  const y = 1 - (((((1.061405429 * t - 1.453152027) * t) + 1.421413741) * t - 0.284496736) * t + 0.254829592) * t * Math.exp(-(x * x) / 2);
  return x >= 0 ? 0.5 * (1 + y) : 0.5 * (1 - y);
}

function cholesky(A: number[][]): number[][] | null {
  const n = A.length, L = A.map(() => new Array(n).fill(0));
  for (let i = 0; i < n; i++) for (let j = 0; j <= i; j++) {
    let s = A[i][j];
    for (let k = 0; k < j; k++) s -= L[i][k] * L[j][k];
    if (i === j) { if (s <= 0) s = 1e-12; L[i][i] = Math.sqrt(s); } else L[i][j] = s / L[j][j];
  }
  return L;
}
