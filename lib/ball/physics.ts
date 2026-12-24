import { BALL_RADIUS_M, PITCH_M, type Vec3 } from "./camera.ts";

/**
 * Ball flight model used both to simulate test deliveries and to fit real ones:
 * gravity + quadratic air drag + an optional constant sideways acceleration before the bounce
 * (swing), then ONE bounce that keeps a fraction of the vertical speed (restitution) and of the
 * horizontal speed (friction/grip) and can change the sideways speed (seam or spin deviation).
 * Spin-induced curve in the air (drift/dip) is folded into the sideways term; no Magnus model.
 */
export const G = 9.81;
/** k = ρ·Cd·A / (2m) for a cricket ball: ρ 1.2 kg/m³, Cd ≈ 0.4–0.5, r 36 mm, m 0.16 kg. */
export const DRAG_K = 0.0069;

export type Flight = {
  t0: number;          // release time (s, video clock)
  X0: Vec3;            // release position (m)
  V0: Vec3;            // release velocity (m/s)
  swing: number;       // sideways acceleration before the bounce (m/s², +x)
  restitution: number; // vertical speed kept at the bounce (0–1)
  grip: number;        // horizontal speed kept at the bounce (0–1)
  deviation: number;   // sideways speed added at the bounce (m/s, +x)
  drag?: number;
};

export type Path = {
  at: (t: number) => Vec3;
  bounce: { t: number; X: Vec3 } | null;
  /** Where the ball centre crosses the batter's stump plane (z = PITCH_M), if it gets there. */
  atStumps: { t: number; X: Vec3 } | null;
  tEnd: number;
};

export function simulate(f: Flight, duration = 1.6, dt = 0.001): Path {
  const k = f.drag ?? DRAG_K;
  const ts: number[] = [], xs: Vec3[] = [];
  let p: Vec3 = [...f.X0], v: Vec3 = [...f.V0], t = 0, bounced = false;
  let bounce: Path["bounce"] = null, atStumps: Path["atStumps"] = null;
  const acc = (v: Vec3): Vec3 => {
    const s = Math.hypot(v[0], v[1], v[2]);
    return [-k * s * v[0] + (bounced ? 0 : f.swing), -G - k * s * v[1], -k * s * v[2]];
  };
  ts.push(0); xs.push([...p]);
  while (t < duration) {
    // Semi-implicit midpoint step: accurate to well under a millimetre over a delivery at 1 ms.
    const a1 = acc(v);
    const vm: Vec3 = [v[0] + 0.5 * dt * a1[0], v[1] + 0.5 * dt * a1[1], v[2] + 0.5 * dt * a1[2]];
    const a2 = acc(vm);
    const np: Vec3 = [p[0] + dt * vm[0], p[1] + dt * vm[1], p[2] + dt * vm[2]];
    const nv: Vec3 = [v[0] + dt * a2[0], v[1] + dt * a2[1], v[2] + dt * a2[2]];
    if (!bounced && np[1] <= BALL_RADIUS_M && nv[1] < 0) {
      // Clamped: a flight that starts at or below ball height bounces now. Unclamped, a near-zero
      // vertical step put the bounce thousands of seconds in the past and this loop ran on from there.
      const s = Math.min(1, Math.max(0, (p[1] - BALL_RADIUS_M) / Math.max(1e-9, p[1] - np[1])));
      const tb = t + s * dt;
      const pb: Vec3 = [p[0] + s * (np[0] - p[0]), BALL_RADIUS_M, p[2] + s * (np[2] - p[2])];
      bounce = { t: f.t0 + tb, X: [pb[0], 0, pb[2]] };
      bounced = true;
      v = [nv[0] * f.grip + f.deviation, -nv[1] * f.restitution, nv[2] * f.grip];
      p = pb; t = tb;
      ts.push(t); xs.push([...p]);
      continue;
    }
    if (!atStumps && p[2] < PITCH_M && np[2] >= PITCH_M) {
      const s = (PITCH_M - p[2]) / (np[2] - p[2]);
      atStumps = { t: f.t0 + t + s * dt, X: [p[0] + s * (np[0] - p[0]), p[1] + s * (np[1] - p[1]), PITCH_M] };
    }
    if (bounced && np[1] < BALL_RADIUS_M) np[1] = BALL_RADIUS_M; // a second bounce is not modelled
    p = np; v = nv; t += dt;
    ts.push(t); xs.push([...p]);
  }
  const at = (time: number): Vec3 => {
    const s = time - f.t0;
    if (s <= 0) return [...xs[0]];
    if (s >= ts[ts.length - 1]) return [...xs[xs.length - 1]];
    let lo = 0, hi = ts.length - 1;
    while (hi - lo > 1) { const m = (lo + hi) >> 1; if (ts[m] <= s) lo = m; else hi = m; }
    const a = (s - ts[lo]) / Math.max(1e-12, ts[hi] - ts[lo]);
    return [0, 1, 2].map((i) => xs[lo][i] + a * (xs[hi][i] - xs[lo][i])) as Vec3;
  };
  return { at, bounce, atStumps, tEnd: f.t0 + duration };
}

export const kmh = (v: Vec3) => 3.6 * Math.hypot(v[0], v[1], v[2]);
