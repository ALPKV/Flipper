import { covariance, levenbergMarquardt } from "./lm.ts";

/**
 * World frame used by everything in lib/ball (metres, seconds):
 *   origin = ground point under the middle stump at the BOWLER's end,
 *   z      = along the pitch towards the batter (batter's stumps at z = PITCH_M),
 *   y      = up,
 *   x      = to the right as seen by the bowler looking down the pitch.
 * The same frame is written into delivery records (see record.ts) for future simulators.
 */
export const PITCH_M = 20.12;          // stumps to stumps (Laws of Cricket, Law 6)
export const STUMP_HEIGHT_M = 0.711;   // top of stumps above the ground (Law 8)
export const STUMPS_WIDTH_M = 0.2286;  // outer edges of the outer stumps (Law 8)
export const STUMP_DIAMETER_M = 0.035; // approximate
export const CREASE_M = 1.22;          // popping crease in front of the stumps (Law 7)
export const RETURN_CREASE_X_M = 1.32; // return creases are 2.64 m apart (Law 7)
export const BALL_RADIUS_M = 0.036;    // men's ball, circumference 22.4–22.9 cm (Law 4)

export type Vec3 = [number, number, number];

/** Pinhole camera: principal point at the image centre, square pixels, no lens distortion. */
export type Camera = { w: number; h: number; f: number; C: Vec3; yaw: number; pitch: number; roll: number };

export const cameraParams = (c: Camera) => [c.f, c.C[0], c.C[1], c.C[2], c.yaw, c.pitch, c.roll];
export const cameraFrom = (p: number[], w: number, h: number): Camera => ({ w, h, f: p[0], C: [p[1], p[2], p[3]], yaw: p[4], pitch: p[5], roll: p[6] });

function axes(c: Camera) {
  const cp = Math.cos(c.pitch), sp = Math.sin(c.pitch), cy = Math.cos(c.yaw), sy = Math.sin(c.yaw);
  const fwd: Vec3 = [sy * cp, sp, cy * cp];
  const r0: Vec3 = [cy, 0, -sy];
  const u0: Vec3 = [fwd[1] * r0[2] - fwd[2] * r0[1], fwd[2] * r0[0] - fwd[0] * r0[2], fwd[0] * r0[1] - fwd[1] * r0[0]];
  const cr = Math.cos(c.roll), sr = Math.sin(c.roll);
  const right: Vec3 = [cr * r0[0] + sr * u0[0], cr * r0[1] + sr * u0[1], cr * r0[2] + sr * u0[2]];
  const up: Vec3 = [-sr * r0[0] + cr * u0[0], -sr * r0[1] + cr * u0[1], -sr * r0[2] + cr * u0[2]];
  return { fwd, right, up };
}

/** Pixel position and depth (m along the view axis); depth ≤ 0 means behind the camera. */
export function project(c: Camera, X: Vec3): { u: number; v: number; depth: number } {
  const { fwd, right, up } = axes(c);
  const d: Vec3 = [X[0] - c.C[0], X[1] - c.C[1], X[2] - c.C[2]];
  const x = d[0] * right[0] + d[1] * right[1] + d[2] * right[2];
  const y = d[0] * up[0] + d[1] * up[1] + d[2] * up[2];
  const z = d[0] * fwd[0] + d[1] * fwd[1] + d[2] * fwd[2];
  return { u: c.w / 2 + (c.f * x) / z, v: c.h / 2 - (c.f * y) / z, depth: z };
}

/** Point at distance `dist` (m) along the viewing ray through pixel (u, v). */
export function pointOnRay(c: Camera, u: number, v: number, dist: number): Vec3 {
  const { fwd, right, up } = axes(c);
  const a = (u - c.w / 2) / c.f, b = -(v - c.h / 2) / c.f;
  const d = [0, 1, 2].map((i) => fwd[i] + a * right[i] + b * up[i]);
  const n = Math.hypot(d[0], d[1], d[2]);
  return [c.C[0] + (dist * d[0]) / n, c.C[1] + (dist * d[1]) / n, c.C[2] + (dist * d[2]) / n];
}

/** Apparent radius (px) of the ball at X. */
export function ballRadiusPx(c: Camera, X: Vec3): number {
  const d = Math.hypot(X[0] - c.C[0], X[1] - c.C[1], X[2] - c.C[2]);
  return (c.f * BALL_RADIUS_M) / d;
}

export function lookAt(C: Vec3, target: Vec3, f: number, w: number, h: number, roll = 0): Camera {
  const d = [target[0] - C[0], target[1] - C[1], target[2] - C[2]];
  return { w, h, f, C, yaw: Math.atan2(d[0], d[2]), pitch: Math.atan2(d[1], Math.hypot(d[0], d[2])), roll };
}

/** Typical phone main camera (26 mm equivalent) focal length in pixels for this frame size. */
export const phoneFocalPx = (w: number, h: number) => (26 / 36) * Math.max(w, h);

/** Named pitch landmarks a user can tap. */
export function landmark(name: LandmarkName): Vec3 {
  const sx = STUMPS_WIDTH_M / 2 - STUMP_DIAMETER_M / 2;
  const end = name.startsWith("far") ? PITCH_M : 0;
  const toward = name.startsWith("far") ? -1 : 1;
  switch (name.replace(/^(far|near)/, "")) {
    case "StumpsBase": return [0, 0, end];
    case "StumpsTop": return [0, STUMP_HEIGHT_M, end];
    case "LeftStumpTop": return [-sx, STUMP_HEIGHT_M, end];
    case "RightStumpTop": return [sx, STUMP_HEIGHT_M, end];
    case "LeftStumpBase": return [-sx, 0, end];
    case "RightStumpBase": return [sx, 0, end];
    case "CreaseLeft": return [-RETURN_CREASE_X_M, 0, end + toward * CREASE_M];
    case "CreaseRight": return [RETURN_CREASE_X_M, 0, end + toward * CREASE_M];
  }
  throw new Error(`Unknown landmark ${name}`);
}
export const LANDMARKS = ["StumpsBase", "StumpsTop", "LeftStumpTop", "RightStumpTop", "LeftStumpBase", "RightStumpBase", "CreaseLeft", "CreaseRight"]
  .flatMap((n) => ["far" + n, "near" + n]) as LandmarkName[];
export type LandmarkName = `${"far" | "near"}${"StumpsBase" | "StumpsTop" | "LeftStumpTop" | "RightStumpTop" | "LeftStumpBase" | "RightStumpBase" | "CreaseLeft" | "CreaseRight"}`;

export type Tap = { name: LandmarkName; u: number; v: number };

export type Calibration = {
  camera: Camera;
  /** Covariance of [f, Cx, Cy, Cz, yaw, pitch, roll] from the tap noise. */
  cov: number[][] | null;
  rmsPx: number;
  /** One-σ uncertainty of the camera position (m) and focal length (px). */
  sigma: { position: Vec3; f: number };
  ok: boolean;
  reason?: string;
};

/**
 * Recovers the camera from tapped pitch landmarks (at least 4 points, ideally both stump sets and
 * a crease). Tap noise `tapSigmaPx` sets the reported uncertainty. A weak prior on the focal length
 * (a typical 1× phone lens, ±40 %) keeps under-determined setups from drifting; enough points override it.
 */
export function calibrate(taps: Tap[], w: number, h: number, tapSigmaPx = 2): Calibration {
  const fail = (reason: string): Calibration => ({ camera: lookAt([0, 1.6, -3], [0, 0, PITCH_M], phoneFocalPx(w, h), w, h), cov: null, rmsPx: Infinity, sigma: { position: [Infinity, Infinity, Infinity], f: Infinity }, ok: false, reason });
  if (taps.length < 4) return fail("Mark at least four pitch points (for example both stump tops and bases).");
  const f0 = phoneFocalPx(w, h);
  const pts = taps.map((t) => ({ X: landmark(t.name), u: t.u, v: t.v }));
  const residuals = (p: number[]) => {
    const cam = cameraFrom(p, w, h), r: number[] = [];
    for (const q of pts) {
      const pr = project(cam, q.X);
      if (pr.depth <= 0.1) { r.push(1e3, 1e3); continue; }
      r.push((pr.u - q.u) / tapSigmaPx, (pr.v - q.v) / tapSigmaPx);
    }
    r.push((p[0] - f0) / (0.4 * f0));
    return r;
  };
  const starts: Vec3[] = [[0, 1.5, -3], [0, 3, -6], [0, 1.5, PITCH_M + 3], [0, 3, PITCH_M + 6], [12, 1.5, PITCH_M / 2], [-12, 1.5, PITCH_M / 2], [0, 6, -10]];
  let best: ReturnType<typeof levenbergMarquardt> | null = null;
  for (const s of starts) for (const fs of [0.6, 1, 1.6]) {
    const init = cameraParams(lookAt(s, [0, 0.3, PITCH_M / 2], f0 * fs, w, h));
    const r = levenbergMarquardt(residuals, init, { maxIter: 80, lower: [0.2 * f0, -60, 0.05, -80, -Math.PI * 2, -1.5, -0.8], upper: [6 * f0, 60, 40, 100, Math.PI * 2, 1.5, 0.8] });
    if (!best || r.cost < best.cost) best = r;
  }
  const camera = cameraFrom(best!.p, w, h);
  const n = pts.length;
  const rmsPx = Math.sqrt(best!.residuals.slice(0, 2 * n).reduce((s, v) => s + v * v, 0) / (2 * n)) * tapSigmaPx;
  const cov = covariance(best!.J, best!.residuals);
  const sd = (i: number) => (cov ? Math.sqrt(Math.max(0, cov[i][i])) : Infinity);
  const sigma = { position: [sd(1), sd(2), sd(3)] as Vec3, f: sd(0) };
  if (rmsPx > 4 * tapSigmaPx + 3) return { camera, cov, rmsPx, sigma, ok: false, reason: `The marked points do not fit one camera (error ${rmsPx.toFixed(1)} px). Check which point is which.` };
  if (!cov || Math.max(...sigma.position) > 1.5) return { camera, cov, rmsPx, sigma, ok: false, reason: "These points do not pin down the camera. Add the other stumps or a crease line." };
  return { camera, cov, rmsPx, sigma, ok: true };
}
