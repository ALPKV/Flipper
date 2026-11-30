# Ball tracking engine (lib/ball) — design, evidence, limits

Status: **experimental, not wired into the app.** Clip Farmer and Speed Check are unchanged.
Nothing here has been validated against a radar gun or measured bounce marks yet; every number
below comes from tests on synthetic deliveries and is labelled that way.

Read with: [research.md](research.md) (competitors, models, licences, physics constants — verified
vs assumed) and [DEVLOG.md](DEVLOG.md) (what was tried, what failed, what's next).

## 1. What already existed (audit)

| Piece | Where | State |
| --- | --- | --- |
| Shot/delivery detection from bat sound | `lib/tracking/hits.ts`, audio worker | Works; powers Clip Farmer |
| Bowling action from pose (MediaPipe, local) | `lib/tracking/pose-actions.ts`, `lib/video/pose-*` | Works as a cue |
| 2D ball tracker (frame differencing + gates + appearance) | `lib/tracking/core.ts`, `lib/speed/track.ts` | On 86 hand-annotated real frames it found 78, with 0 wrong associations; holdout 18/18 within 0.6 px |
| Speed Check (average speed from timing + pitch landmarks) | `lib/speed/*` | Live, but refused all 9 real deliveries (honestly) |
| Exports, WebCodecs, large files | `lib/video/*` | Works |

Missing before this work: a camera model, 3D reconstruction, bounce/line/length, uncertainty on
anything except Speed Check, and a storage format for deliveries.

## 2. Architecture

```
video ─► delivery detection (existing: sound + pose)            lib/tracking, lib/video
      ─► 2D ball detection + tracking (existing tracker; WASB next) lib/tracking, lib/speed/track.ts
      ─► camera calibration from tapped stumps/creases       lib/ball/camera.ts   (new)
      ─► physics-constrained 3D flight fit + uncertainty      lib/ball/fit.ts      (new)
      ─► per-quantity reliability gate (σ thresholds)          lib/ball/fit.ts      (new)
      ─► delivery record v1 (JSON, SI, fixed world frame)      lib/ball/record.ts   (new)
      ─► features: pitch map, consistency, history, simulator  (later, read records only)
```

Each stage has one job and a plain data contract, so the detector can be swapped (classical →
WASB) without touching calibration or physics, and features only ever read delivery records.

- **Camera** (`camera.ts`): pinhole, principal point at the centre, no distortion. Recovered by
  least squares from ≥ 4 tapped landmarks (stump tops/bases at either end, crease corners),
  multi-start, with a weak prior on focal length (typical 1× phone lens, ±40 %). Returns the
  covariance implied by the tap error.
- **Physics** (`physics.ts`): gravity, quadratic drag (k = ρCdA/2m ≈ 0.0069 /m, assumed — see
  research.md), constant sideways acceleration before the bounce (swing/drift), one bounce with
  vertical restitution, horizontal grip and a sideways velocity change (seam/spin).
- **Fit** (`fit.ts`): Levenberg–Marquardt on reprojection error of the ball centre (and its apparent
  radius when ≥ 1.5 px), 10 parameters, multi-start along the first sighting's viewing ray.
  σ = linearised fit covariance ⊕ spread of re-fits under cameras drawn from the calibration
  covariance. Each output is `reliable` only if σ is under a fixed limit (speed 4 km/h, length 0.5 m,
  line 10 cm, swing 10 cm, stump plane 8 cm). Refuses < 6 sightings or a track the model cannot
  explain (rms > 3σ + 1 px — e.g. a bird, a fielder, a wrong association).
- **Record** (`record.ts`): `flipper.delivery` v1 — release state, model parameters, metrics with σ
  and reliability, 10 ms samples for replay, raw observations, `validated: false`. The fixed world
  frame and axis mapping to Unity/Unreal are documented in the type. This is the simulator hook;
  no simulator is built.

## 3. Evidence so far (synthetic only)

`scripts/ball-eval/observability.mts` simulates thousands of deliveries (fast 130–148 km/h, medium
108–122, spin 72–86; random line, length 1–10 m, swing, seam/spin deviation), views them from four
phone positions at 30/60/120/240 fps, adds detector noise, 10 % missed frames and tap noise on the
landmarks, then calibrates and fits exactly as the app would. Results: `scripts/ball-eval/results/`.
Assumed: Gaussian centroid noise, perfect association (no wrong objects), no motion blur, ball
hidden for the first 0.05 s (bowler) and beyond 18.6 m (bat). **This shows what the geometry and
physics allow, not what Flipper achieves on real video.**

Median error, 30 trials per cell, 1 px noise with size cue ("stress" = 3 px noise, no size cue, 20 trials):

| Camera | Speed | Length | Line | Stump-plane x | Error bars honest? (truth within 2σ) |
| --- | --- | --- | --- | --- | --- |
| Behind bowler, 1.6 m, 60 fps | 0.7–1.5 km/h | 8–12 cm | ≈ 1 cm | 1–2 cm | 90–100 % |
| same, **stress** | 1.8–4.6 km/h | 18–30 cm | 1–1.5 cm | 3–5 cm | 90–100 %; confidently wrong ≤ 5 % |
| Behind bowler, 1.6 m, 240 fps, stress | 0.8–2.3 km/h | 13–16 cm | ≈ 1 cm | 2–3 cm | 85–100 % |
| Behind bowler, 3.5 m (raised) | speed often unreliable at ≤ 60 fps | 4–8 cm | ≈ 1 cm | 1–3 cm | 80–100 % |
| Side-on, 15 m | ≈ 1 km/h | 3–7 cm | **6–26 cm (unreliable, flagged)** | 10–29 cm (flagged) | 80–100 % |
| Behind batter, 3 m | 1–11 km/h | 4–40 cm | < 2 cm | 2–5 cm | 75–100 %; **confidently wrong on length up to 20 %** |

What this says:
1. **The usual phone spot, behind the bowler at chest height, is a good choice.** Line and stump
   intersection are well determined, and length to ~10–30 cm, *if* the tracker delivers a clean
   track. This revises the earlier Speed Check note ("pixels cannot locate the airborne ball"):
   that is true for a single frame, but a whole flight under gravity that must bounce on the
   ground plane pins down depth.
2. **Frame rate matters less than tracking quality** in this experiment: 3 px noise costs more
   than going from 240 to 60 fps. At 30 fps fast-bowling speed is often flagged unreliable.
   Real blur at 30 fps (≈ 1.2 m per frame at 140 km/h) will make 30 fps worse than modelled.
3. **Side-on cannot measure line**; it should be used only as a second camera.
4. **Behind the batter is unsafe with the current fitter** (wrong answers that look certain).
   It stays unsupported until the fit is fixed and re-tested.
5. Swing in cm is recovered to ~1–3 cm here, but only because the model matches the simulator.
   Real swing is not constant; treat swing as "direction + rough size".

## 4. What one phone can and cannot give

| Quantity | Single camera behind bowler | Needs |
| --- | --- | --- |
| Line at bounce, stump-plane crossing (x) | Yes, if tracked (σ ≈ 1–5 cm synthetic) | real-footage validation |
| Length (bounce position) | Yes, σ ≈ 10–30 cm | validation with bounce marks |
| Speed at first sighting | Yes at ≥ 60 fps, σ ≈ 1–5 km/h | radar comparison; not yet "release speed" |
| Swing / seam movement | Direction yes; size rough | 2 cameras or ≥ 120 fps for confidence |
| Bounce height, ball height at stumps (y) | Weak (often flagged) | side camera |
| LBW / would-hit | Experimental only, with probability | pad/bat contact handling, validation |
| Spin rate, seam position | **No** | ≥ 240 fps close-up, or sensor ball |

## 5. Detector choice (from research.md)

- **WASB** (MIT, 1.5 M params, 3 stacked frames → heatmap) is the leading candidate: best F1 on 5
  ball-tracking benchmarks, small enough for the browser via onnxruntime-web. **TrackNetV3** (MIT) is
  the alternative. **Ultralytics YOLO is AGPL-3.0** (including trained weights) — not used.
- Neither has cricket weights. There is no large, permissively licensed behind-the-bowler cricket
  dataset, so a learned detector needs our own labelled clips (≈ 2–5 k frames to start).
- Until then the existing classical tracker stays; the fit's rms check and σ gates catch tracks that
  do not fly like a ball.

## 6. Local vs mobile vs cloud

| | Browser on the phone/PC (now) | Native mobile model | Cloud GPU |
| --- | --- | --- | --- |
| Cost | $0 | $0 + app store fees | per-minute GPU; grows with users |
| Privacy | video never leaves device | same | uploads video |
| Speed | fit ≈ 0.1–0.4 s per delivery (measured, Node, PC); detector TBD | fastest | fast, plus upload time |
| Verdict | **default** | later, if browser inference is too slow on phones | only opt-in, for training data |

## 7. Feature priority (feasibility × accuracy × usefulness × cost)

1. **Pitch map + line/length + consistency score** — directly from records; the strongest measured
   quantities. Next to build once real-footage validation passes.
2. **Speed with ± range** from the fit (replacing/complementing Speed Check's timing method).
3. **Trajectory overlay** in review/export (reuse `lib/speed/overlay.ts`).
4. History and player profiles (records are already the storage unit; local-first).
5. Swing/seam direction; experimental stump prediction with probability.
6. Later: batting shot classification and footwork (pose), coaching text from records (only from
   reliable numbers), LBW, simulator replay.

## 8. How to get ground truth (needed before any of this ships)

One session, ~1 hour, all free or cheap:
1. Phone on a tripod 2–3 m behind the bowler's stumps, ~1.6 m high, landscape, 60 and 240 fps clips.
2. **Bounce marks**: chalk the pitch (or a thin layer of sand) so each delivery leaves a mark;
   photograph it with a tape measure from the stumps after each ball → length and line truth (±3 cm).
3. **Speed**: a radar gun (borrow from a club, or a ~$100 consumer gun) held behind the bowler, read
   aloud so the audio carries it; or a second phone side-on at 240 fps over two chalk lines 2 m apart.
4. Tap the landmarks once per session; note pitch length if not 20.12 m.
5. 50+ deliveries across pace and spin, day and indoor, red/white/pink.
Then `scripts/speed-eval`-style annotations + a new `scripts/ball-eval/real.mts` give real error
numbers with a held-out split.
