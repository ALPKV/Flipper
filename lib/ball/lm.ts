/**
 * Small dense least-squares toolkit (no dependencies): Levenberg–Marquardt with a numeric Jacobian,
 * and the parameter covariance that comes with it. Sizes here are tiny (≤ 12 parameters).
 */

export type Residuals = (p: number[]) => number[];

export function solve(A: number[][], b: number[]): number[] | null {
  const n = b.length, M = A.map((row, i) => [...row, b[i]]);
  for (let c = 0; c < n; c++) {
    let piv = c;
    for (let r = c + 1; r < n; r++) if (Math.abs(M[r][c]) > Math.abs(M[piv][c])) piv = r;
    if (Math.abs(M[piv][c]) < 1e-300) return null;
    [M[c], M[piv]] = [M[piv], M[c]];
    for (let r = 0; r < n; r++) {
      if (r === c) continue;
      const f = M[r][c] / M[c][c];
      if (f) for (let k = c; k <= n; k++) M[r][k] -= f * M[c][k];
    }
  }
  return M.map((row, i) => row[n] / row[i]);
}

export function invert(A: number[][]): number[][] | null {
  const n = A.length, cols: number[][] = [];
  for (let j = 0; j < n; j++) {
    const e = Array.from({ length: n }, (_, i) => (i === j ? 1 : 0));
    const x = solve(A, e);
    if (!x || x.some((v) => !Number.isFinite(v))) return null;
    cols.push(x);
  }
  return A.map((_, i) => cols.map((c) => c[i]));
}

export function jacobian(f: Residuals, p: number[], r0 = f(p), steps?: number[]): number[][] {
  const J = r0.map(() => new Array(p.length).fill(0));
  for (let j = 0; j < p.length; j++) {
    const h = steps?.[j] ?? 1e-6 * Math.max(1, Math.abs(p[j]));
    const q = p.slice(); q[j] += h;
    const r1 = f(q);
    for (let i = 0; i < r0.length; i++) J[i][j] = (r1[i] - r0[i]) / h;
  }
  return J;
}

const sumSq = (r: number[]) => r.reduce((s, v) => s + v * v, 0);

export type LMResult = { p: number[]; cost: number; residuals: number[]; J: number[][]; iterations: number; converged: boolean };

/** Minimises Σ r(p)². Residuals should already be divided by their standard deviations. */
export function levenbergMarquardt(f: Residuals, p0: number[], opts: { maxIter?: number; steps?: number[]; lower?: number[]; upper?: number[] } = {}): LMResult {
  const clamp = (p: number[]) => p.map((v, i) => Math.min(opts.upper?.[i] ?? Infinity, Math.max(opts.lower?.[i] ?? -Infinity, v)));
  let p = clamp(p0), r = f(p), cost = sumSq(r), lambda = 1e-3, converged = false, it = 0;
  let J = jacobian(f, p, r, opts.steps);
  for (; it < (opts.maxIter ?? 60); it++) {
    const n = p.length;
    const JtJ = Array.from({ length: n }, (_, a) => Array.from({ length: n }, (_, b) => J.reduce((s, row) => s + row[a] * row[b], 0)));
    const g = Array.from({ length: n }, (_, a) => J.reduce((s, row, i) => s + row[a] * r[i], 0));
    let improved = false;
    for (let tries = 0; tries < 10; tries++) {
      const A = JtJ.map((row, a) => row.map((v, b) => (a === b ? v + lambda * (v || 1e-12) : v)));
      const d = solve(A, g.map((v) => -v));
      if (!d) { lambda *= 10; continue; }
      const q = clamp(p.map((v, i) => v + d[i]));
      const rq = f(q), cq = sumSq(rq);
      if (Number.isFinite(cq) && cq < cost) {
        const rel = (cost - cq) / Math.max(cost, 1e-12);
        p = q; r = rq; cost = cq; lambda = Math.max(1e-9, lambda / 3); improved = true;
        if (rel < 1e-9) converged = true;
        break;
      }
      lambda *= 8;
    }
    if (!improved) { converged = true; break; }
    J = jacobian(f, p, r, opts.steps);
    if (converged) break;
  }
  return { p, cost, residuals: r, J, iterations: it, converged };
}

/** Parameter covariance (JᵀJ)⁻¹, scaled by the reduced χ² when `scale` is set. */
export function covariance(J: number[][], residuals: number[], scale = false): number[][] | null {
  const n = J[0]?.length ?? 0;
  const JtJ = Array.from({ length: n }, (_, a) => Array.from({ length: n }, (_, b) => J.reduce((s, row) => s + row[a] * row[b], 0)));
  const C = invert(JtJ);
  if (!C) return null;
  const dof = residuals.length - n;
  const s = scale && dof > 0 ? Math.max(1, sumSq(residuals) / dof) : 1;
  return C.map((row) => row.map((v) => v * s));
}

/** σ of a derived quantity q(p), by linear propagation through the covariance. */
export function propagate(q: (p: number[]) => number, p: number[], C: number[][], steps?: number[]): number {
  const g = p.map((v, j) => {
    const h = steps?.[j] ?? 1e-6 * Math.max(1, Math.abs(v));
    const a = p.slice(), b = p.slice(); a[j] += h; b[j] -= h;
    return (q(a) - q(b)) / (2 * h);
  });
  let s = 0;
  for (let i = 0; i < g.length; i++) for (let j = 0; j < g.length; j++) s += g[i] * C[i][j] * g[j];
  return Math.sqrt(Math.max(0, s));
}
