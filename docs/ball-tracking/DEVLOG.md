# Ball tracking — development log

## 2026-11-28 — engine v0 (calibration, physics fit, records, observability experiment)

**Constraint from the owner:** do not change Clip Farmer. Nothing outside `lib/ball/`,
`scripts/ball-eval/`, `tests/ball.test.ts` and `docs/ball-tracking/` was touched.

Done
- Research pass (subagent) → `research.md`. Key decisions: WASB/TrackNetV3 (MIT) over Ultralytics
  YOLO (AGPL-3.0); no usable public cricket dataset; CrickRoo not found online under that name.
- Audit of existing tracking (see README §1).
- `lib/ball/lm.ts` — dependency-free Levenberg–Marquardt + covariance + error propagation.
- `lib/ball/camera.ts` — world frame, Laws-of-Cricket landmarks, pinhole camera, calibration from taps.
- `lib/ball/physics.ts` — gravity + drag + swing + one bounce.
- `lib/ball/fit.ts` — 3D flight fit with σ and reliability flags; refusals.
- `lib/ball/record.ts` — `flipper.delivery` v1 (simulator-ready).
- `tests/ball.test.ts` — 7 tests (projection, bounce, calibration, refusals, honesty of σ, record).
- `scripts/ball-eval/observability.mts` — synthetic experiment; results in `results/`.

Experiments
- v0, 1 px noise, 30 trials × 48 cells (415 s): behind-bowler 1.6 m best overall; side-on cannot
  do line; behind-batter has 7–10 % confidently-wrong length.
- Stress (3 px, no size cue, 20 trials): behind-bowler degrades gracefully (length 15–30 cm,
  σ still honest); behind-batter confidently wrong on length up to 20 %.

Failures / surprises
- First quick run had a confident 8 km/h error (behind batter, 120 fps) → added the
  "confidently wrong" metric (reliable but > 3σ off). Cause not yet diagnosed; likely a local
  minimum in the fit (start points) for a camera facing the ball.
- Earlier Speed Check claim "ground-plane calibration cannot locate the airborne ball" is only true
  per frame; a full physics fit does. SPEED-CHECK.md left unchanged (Speed Check is live).

Not done / next
1. Run the real tracker (`lib/speed/track.ts`) on `tests/speed-synthetic.ts` videos → fit, end to end.
2. Collect ground-truth session (README §8). Existing 9 real deliveries only have far-stump taps,
   which is not enough to calibrate.
3. Fix behind-batter local minima (more starts, or initialise from the bounce).
4. WASB in the browser via onnxruntime-web: export, measure speed on a phone, label ~2 k frames.
5. Only after (2): pitch map UI behind a flag, reading delivery records.
