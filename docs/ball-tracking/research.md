# Flipper ball-tracking research

Compiled 2026-11-28. It draws on about 30 web searches and page reads.

**Conventions**
- **[V]** means VERIFIED. The claim is backed by the cited URL, which was opened directly or seen in a search-result snippet; snippet-only claims are marked "(snippet)".
- **[A]** means ASSUMPTION or inference. Treat it as unverified.
- Vendor accuracy statements are quoted as vendor claims. They have not been validated.

---

## 1. Products

### 1.1 Summary table

| Product | Camera / sensor setup | Measures | Processing | Accuracy / fps requirement | Pricing | Calibration |
|---|---|---|---|---|---|---|
| **Fulltrack AI** (Maiden AI Inc) | Single iPhone/iPad on a tripod, pointed at the playing area [V](https://apps.apple.com/us/app/fulltrack-ai/id1568524044) | 3D ball trajectory, pitch maps, ball-by-ball video; bowling graphs (speed, swing, spin); shot wagon wheel [V](https://apps.apple.com/us/app/fulltrack-ai/id1568524044). Third-party listing says spin "(revs and type)" (snippet) [V](https://www.toolmage.com/en/tool/fulltrack-ai/) | Video and data "stored in the cloud". The listing does not say where inference runs [V](https://apps.apple.com/us/app/fulltrack-ai/id1568524044) | Release notes cite "120fps and 1080p filming" [V](https://apps.apple.com/us/app/fulltrack-ai/id1568524044). No independent accuracy data found | IAPs listed $19.99 to $479.99, including Coach+ at $149. A reviewer describes a free tier of 75 deliveries/month and about $10/month for 300 deliveries [V](https://apps.apple.com/us/app/fulltrack-ai/id1568524044) | Not documented on the listing. A comparison site lists the kit as "Phone, tripod, 6 stumps" (snippet) [V](https://aitoolsbakery.com/?p=20200) |
| **CrickRoo** | **Not found.** Two web searches ("CrickRoo app", "CrickRoo cricket ball tracking") returned no app or product with this name. Absence is not proof it doesn't exist; it may be a spelling variant | n/a | n/a | n/a | n/a | n/a |
| **PitchVision** | Sensor-based. The Solo kit uses two sensors, one at the bowling crease and one at the pitch about 4 m from the return; adding back-wall and stump sensors gives bounce, deviation and wicket-ball data. The PV/One adds a camera (snippet) [V](https://www.pitchvision.com/products), [V](https://www.redbull.com/in-en/pitchvision-pv-one) | Pace, line, length, crease data; bounce, deviation/spin, stumps hits with the extra sensors (snippet) | Local hardware plus app [A] | Not found | Not found. Marketed as priced "around that of a bowling machine" (snippet) [V](https://www.digit.in/features/general/sports-tech-meet-pitchvision-your-techie-cricket-coach-29540.html) | Physical mat placement. Setup said to take about 10 min (snippet) |
| **Hawk-Eye** (Sony) | "six or more" computer-linked cameras around the field (snippet) [V](https://www.topendsports.com/sport/cricket/equipment-hawkeye.htm) | Full 3D trajectory, LBW projection, speed, bounce, swing | Dedicated servers | Claimed accuracy of 5 mm (snippet, secondary source) [V](https://www.topendsports.com/sport/cricket/equipment-hawkeye.htm). The Cambridge swing review describes it as multiple high-speed cameras plus triangulation, used in cricket since 2001 [V](https://www.cambridge.org/core/product/389B2E66A420FF51FAB3EC2186AFE0AE/core-reader) | Broadcast/enterprise | Multi-camera survey calibration [A] |
| **Trackman Cricket** | **Radar** plus optional iPhone camera app(s) for single or multi-angle video. The camera app requires the Trackman Cricket radar to get tracking data [V](https://apps.apple.com/app/id6756670008) | Radar ball data. Video at "all fps options supported by the device", up to 240 fps (snippet) | Radar hardware; iPad "Trackman Cricket Pro" app controls sessions [V](https://apps.apple.com/app/id6756610867) | Not found | Not found (radar hardware) | Radar-based [A] |
| **SPEEDUP Cricket** | Single phone on a tripod 1.5 to 3 m from the bowling line (snippet) [V](https://apps.apple.com/us/app/id1532409312) | Ball speed only | On-phone [A] | Vendor claim: about 3 km/h accuracy (snippet). Says lighting and background contrast matter | Not captured | Distance-between-frames method [A] |
| **Ludimos** | Single phone (snippet) [V](https://apps.apple.com/app/id1502154672) | Speed, line and length, pitch map | Not stated | Listing note says speeds read better with the camera close behind the stumps, and that some readings ran 15 to 20 km/h high before a fix (snippet). This is a useful failure-mode signal | Not captured | Not documented |
| **NV Play VisionAI** | Club video tracking product (snippet) [V](https://www.nvplay.com/products/visionai) | Not read in detail | Not read | Not read | Not read | Not read |
| HackerNoon "phone speed gun" write-up | Single phone at 60 fps | Speed | Not captured | Authors report getting the physics wrong at first (misread distance). They say spin cannot be reliably measured at 60 fps (snippet) [V](https://hackernoon.com/we-built-a-cricket-speed-gun-from-a-phone-camera-and-got-the-physics-wrong) | Not captured | Not captured |

Not researched due to the call budget: StanceBeam (a bat sensor, not ball tracking [A]), Quintic, Bolt/SportsMechanics, and the Speedball radar gun.

### 1.2 Takeaways
- [V] Every app-only competitor found uses **one phone on a tripod**. Fulltrack advertises 120 fps and 1080p and stores data in the cloud.
- [V] Ludimos's own release note shows **speed bias of 15 to 20 km/h** from a bad camera position or calibration. Single-camera speed is calibration-sensitive.
- [A] Fulltrack's "6 stumps" kit suggests it uses the stumps at both ends as calibration landmarks. This is unconfirmed.
- [V] Trackman, the premium option, uses **radar for the measurement** and phones only for video.

---

## 2. Methods and papers

### 2.1 Ball detectors (heatmap, multi-frame)

| Method | Key idea | Reported metrics (dataset) | Code + LICENSE |
|---|---|---|---|
| **TrackNetV2** | U-Net heatmap over 3 stacked frames; outputs a per-frame heatmap | In the WASB paper: F1 86.6 soccer, 89.4 tennis, 90.5 badminton; 11.3M params [V](https://arxiv.org/html/2311.05237) | Original code not checked. Evaluation code is reproduced in WASB (MIT) [V](https://github.com/nttcom/WASB-SBDT) |
| **TrackNetV3** | TrackNetV2 plus estimated background image, mixup, and a "rectification" inpainting module that fills occluded trajectory gaps | Shuttlecock test split: Acc 97.51%, P 97.79%, R 99.33%, **F1 98.56%**, 25.11 FPS, vs TrackNetV2 F1 97.03% and YOLOv7 F1 68.00% [V](https://github.com/qaz812345/TrackNetV3) | github.com/qaz812345/TrackNetV3. README says **MIT**, covering code and pretrained checkpoints [V](https://github.com/qaz812345/TrackNetV3). LICENSE file not opened directly |
| **TrackNetV4** | Adds learnable **motion attention maps**: frame differences modulated by a motion prompt layer and fused with visual features. A plug-in for V2/V3 | Project page claims improvement on tennis and shuttlecock but gives no numbers [V](https://tracknetv4.github.io) | github.com/TrackNetV4/TrackNetV4. **Licence not stated** on the project page. Its dataset is **research-only** [V](https://tracknetv4.github.io) |
| **TrackNetV5** | arXiv 2512.02789. Describes V4 as "motion priors via absolute frame differences" (snippet) [V](https://arxiv.org/abs/2512.02789v2) | Not read | Not checked |
| **WASB** (BMVC 2023, NTT) | HRNet-style high-resolution features with stride removed in the stem, position-aware training, and temporal-consistency inference. Input 3 frames at **288x512** | F1 / AP at a 4 px threshold, **step 1**: soccer 88.2/86.2, **tennis 95.6/94.2**, badminton 93.1/91.6, volleyball 88.0/83.2, basketball 82.6/77.1. Beats TrackNetV2, ResTrackNetV2, MonoTrack, DeepBall and BallSeg on all 5. **Only 1.5M params.** FPS on GPU: 35 tennis at step 1, 58 at step 3 [V](https://arxiv.org/html/2311.05237) | github.com/nttcom/WASB-SBDT, **MIT** [V](https://github.com/nttcom/WASB-SBDT) |
| ResTrackNetV2 / MonoTrack / DeepBall / BallSeg | Baselines | In the WASB tables above. ResTrackNetV2 has 1.2M params with tennis F1 90.3 [V](https://arxiv.org/html/2311.05237) | Evaluation code in WASB (MIT) |

WASB dataset details [V](https://arxiv.org/html/2311.05237):

| Dataset | Resolution | FPS | Train frames |
|---|---|---|---|
| Tennis | 1280x720 | 30 | 14,160 |
| Badminton | 1280x720 | 30 | 78,558 |
| Soccer | 1920x1080 | 25 | 11,994 |
| Volleyball | n/a | n/a | 143k |
| Basketball | n/a | n/a | 244k |

Notes on the WASB results:
- [V] Step 1 inference costs about 2x FPS compared with step 3 (step 3 tennis F1 is 94.0).
- [A] Because the reported FPS is on a desktop GPU, phone or browser speeds will be much lower. 1.5M params at 288x512 is still in the realistic range for WebGPU.

### 2.2 General single-frame detectors (licences)

| Model | Licence | Notes |
|---|---|---|
| **Ultralytics YOLOv8 / YOLO11 / YOLO26** | **AGPL-3.0** or a paid Enterprise licence | "All Ultralytics YOLO trained models fall under the AGPL-3.0 License by default". Embedding in commercial products or SaaS needs the Enterprise License [V](https://www.ultralytics.com/license). **Avoid for Flipper** unless the whole app is AGPL. |
| **RT-DETR** (lyuwenyu) | Apache-2.0 per the HF model cards (snippet) [V](https://huggingface.co/PekingU/rtdetr_r34vd/blob/main/README.md?code=true). Repo LICENSE not opened | Repo added sliced inference for small objects (2024); RT-DETRv4 released Nov 2025 (snippet) [V](https://github.com/lyuwenyu/RT-DETR) |
| **D-FINE** | Apache-2.0 per Roboflow (snippet) [V](https://playground.roboflow.com/models/ustc/d-fine). A HF repackager warns of a "research-use" note, so check the repo LICENSE [V](https://huggingface.co/fastforks/dfine) | COCO results (vendor): D-FINE-L 54.0 AP at 124 FPS on T4 |
| **YOLOX** (Megvii) | Apache-2.0 (snippet) [V](https://playground.roboflow.com/models/compare/rtmdet-vs-yolox) | Nano to X sizes |
| **RTMDet** | Conflicting: Roboflow lists GPL-3.0; the mmdetection repackage says Apache-2.0 (snippet) [V](https://huggingface.co/LibreYOLO/LibreRTMDetx) | Verify the mmdetection LICENSE |

[V] Detectors that see one frame at a time do poorly on fast, blurred balls. On shuttlecock data YOLOv7 reached F1 68.0% against 98.6% for TrackNetV3 [V](https://github.com/qaz812345/TrackNetV3). Multi-frame heatmap models are therefore preferred.

### 2.3 Monocular 3D trajectory reconstruction

| Paper | Key idea | Code / licence |
|---|---|---|
| **TT3D** (Gossard, Ziegler, Zell, CVSport 2025, arXiv 2504.10035) | Physics-based fit of the flight trajectory. Searches over the **bounce state** that minimises reprojection error. Auto-calibration finds table corners from a segmentation mask [V](https://arxiv.org/html/2504.10035v1) | Not checked |
| **Where Is The Ball** (Ponglertnapakorn, Suwajanakorn, arXiv 2506.05763) | 3D trajectory from 2D monocular tracks with bounce and hit physics. Notes that ball **size is too small to use for depth** at tennis or soccer distances [V](https://arxiv.org/html/2506.05763v1) | Not checked |
| **Uplifting Table Tennis** (Kienzle et al., arXiv 2511.20250) | Learned 2D-to-3D uplifting model: input is the 2D ball track plus table keypoints; output is the 3D trajectory and initial spin [V](https://arxiv.org/html/2511.20250) | Not checked |
| SynthNet (tennis) | Two-stage: detect hits and bounces, then physics-based 3D reconstruction (as described in Where Is The Ball) [V](https://arxiv.org/html/2506.05763v1) | Not read |
| Learning 3D localisation from 2D labels using laws of motion (arXiv 2310.17462) | Physics as supervision [V](https://arxiv.org/pdf/2310.17462) | Not checked |

### 2.4 Cricket-specific

| Paper | Key idea | Metrics | Code |
|---|---|---|---|
| Abbas et al., arXiv 2211.12009 | MobileNet and YOLO segment delivery shots from broadcast; RetinaNet tracks the ball; landing point from the y-axis track gives full / good / short length classes | **No numbers in the abstract** ("high level of accuracy") [V](https://arxiv.org/abs/2211.12009) | None linked |
| PeerJ preprint 3402 | Umpire assistance (no-ball, LBW) using **a single smartphone camera** (snippet) [V](https://peerj.com/preprints/3402) | Page returned 403; not read | Not checked |
| HAW Hamburg thesis | Cricket ball tracking thesis (snippet only) [V](https://reposit.haw-hamburg.de/bitstream/20.500.12738/9138/1/HAW_Thesis_Final_.pdf) | Not read | Not read |
| Analytics Vidhya "Howzatt" tutorial | DIY cricket ball tracking (snippet) [V](https://analyticsvidhya.com/?p=64510) | Not read | Not read |

### 2.5 Physics-constrained fitting (method summary)
- [V] The drag model is F_D = ½ C_D ρ A v², with ρ = 1.225 kg/m³ at standard conditions [V](https://www.cambridge.org/core/product/389B2E66A420FF51FAB3EC2186AFE0AE/core-reader).
- [V] Swing is modelled as a lateral force coefficient C_S on the same ½ρAv² basis [V](https://www.cambridge.org/core/product/389B2E66A420FF51FAB3EC2186AFE0AE/core-reader).
- [A] Recommended fit for Flipper:
  - Model the flight as two ballistic segments (release to bounce, bounce to batter). Each segment has gravity, a quadratic drag term and an optional constant lateral force.
  - Fit both segments jointly to the 2D detections by minimising reprojection error, in the style of TT3D.
  - Constrain the bounce point to lie on the pitch plane (z = 0).
  - This is the standard approach in the TT3D and Where Is The Ball papers, adapted to cricket.

---

## 3. Datasets

| Dataset | Sport | Size | Licence | Source |
|---|---|---|---|---|
| WASB benchmark (5 sports) | Soccer, tennis, badminton, volleyball, basketball | 11k to 244k train frames per sport (table above) | Repo is MIT. **Per-dataset licences not verified**; the tennis and badminton sets derive from earlier TrackNet data [A] | [V](https://arxiv.org/html/2311.05237) |
| Shuttlecock Trajectory Dataset (TrackNetV2/V3) | Badminton | 78.6k train frames (WASB split) | **Not stated** on the TrackNetV3 page | [V](https://hackmd.io/Nf8Rh1NrSrqNUzmO0sQKZw) via [V](https://github.com/qaz812345/TrackNetV3) |
| TrackNetV4 multi-ball dataset | Multi | Not given | **Research-only** data use agreement, so not commercially usable | [V](https://tracknetv4.github.io) |
| Roboflow Universe "cricket ball tracker" (uopcrictrakcr) | Cricket | **936 images** (snippet) | Not verified (page returned 403). Roboflow projects are commonly CC BY 4.0 [A] | [V](https://universe.roboflow.com/uopcrictrakcr/cricket-ball-tracker) |
| Other Roboflow cricket-ball projects | Cricket | Unknown | Unknown | [cricket-dataset-z2wkt](https://universe.roboflow.com/cricket-ball-tracking-dataset/cricket-dataset-z2wkt), [new-ball-tracking](https://universe.roboflow.com/cricket-ball-tracking-dataset/new-ball-tracking), [cricketballdetection](https://universe.roboflow.com/balltracking-9qkqk/cricketballdetection-wwquu), [cricket-ball-xnjzc](https://universe.roboflow.com/cricket-ball-tracker/cricket-ball-xnjzc), [cricket-ball-prediction](https://universe.roboflow.com/akel-varghese/cricket-ball-prediction) |

- [A] No large, permissively licensed, **behind-the-bowler cricket video** dataset with per-frame ball labels was found. Flipper will probably need its own labelled set, bootstrapped by pretraining on tennis and badminton heatmap data. Check each dataset's licence before using it commercially.

---

## 4. Browser on-device inference

| Runtime | Facts |
|---|---|
| **onnxruntime-web** | WebGPU and WASM backends [V](https://opensource.microsoft.com/blog/2024/02/29/onnx-runtime-web-unleashes-generative-ai-in-the-browser-using-webgpu/). Community YOLO benchmark app supports both (no numbers captured) [V](https://awesome.ecosyste.ms/projects/github.com%2Fnomi30701%2Fyolo-model-benchmark-onnxruntime-web) |
| **LiteRT.js** (Google, released 2026-07-09) | `.tflite` models. CPU via XNNPACK/WASM, GPU via WebGPU (ML Drift), NPU via WebNN (experimental) [V](https://developers.googleblog.com/en/litertjs-googles-high-performance-web-ai-inference/). Vendor claims (benchmarks on an M4 MacBook, no mobile numbers):<br>- "up to 3x" faster than other web runtimes<br>- GPU/NPU 5 to 60x faster than CPU |
| **TensorFlow.js** | Can use LiteRT.js for inference [V](https://developers.googleblog.com/en/litertjs-googles-high-performance-web-ai-inference/) |
| **MediaPipe** | Not researched (budget) |

Measured data points:
- [V] **Browser vs native gap:** an academic study (50 PCs, 20 phones) found in-browser inference slower than native by **15.8x on mobile CPU** and **7.8x on mobile GPU** [V](https://arxiv.org/pdf/2402.05981v2.pdf).
- [V] **Only phone WebGPU number found:** Pixel 8 Pro, embedding model (not a detector), WASM 902 ms vs WebGPU 193 ms [V](https://huggingface.co/spaces/Xenova/webgpu-embedding-benchmark/discussions/31).
- [A] Expect a small (about 1.5M param) heatmap net at 288x512 to run at several to tens of ms per inference on a recent phone with WebGPU. 240 fps video therefore **cannot be processed in real time**; it has to be processed after capture (decode the clip, run on a short window around the delivery). Benchmark on target devices before committing.

---

## 5. Physics facts

| Quantity | Value | Status / source |
|---|---|---|
| Pitch length | 22 yd = **20.12 m** (between the bowling creases) | [V] MCC Laws 2017 Code, 4th ed. (2026), Law 6.1 [link](https://www.lords.org/getmedia/1d908298-5c44-468d-b6a7-e1414a1296e0/Laws-of-Cricket-2017-Code-4th-Edition-(2026)_3.pdf) |
| Pitch width | 10 ft = 3.05 m | [V] Law 6.1 (same PDF) |
| Bowling crease length | 8 ft 8 in = **2.64 m**, stumps centred | [V] Law 7.2 |
| Popping crease | **4 ft = 1.22 m** in front of the bowling crease | [V] Law 7.3 |
| Return creases | 4 ft 4 in = **1.32 m** each side of the middle-stump line, so **2.64 m apart** | [V] Law 7.4 |
| Wicket width | 9 in = **22.86 cm** | [V] Law 8.1 |
| Stump height | 28 in = **71.12 cm** | [V] Law 8.2 |
| Stump diameter | 3.50 to 3.81 cm | [V] Law 8.2 |
| Bails | 10.95 cm long; max 1.27 cm above the stumps | [V] Law 8.3 |
| Ball mass (men's, Size 1) | **156 to 163 g** (5.5 to 5.75 oz) | [V] Law 4.1 |
| Ball circumference | 22.4 to 22.9 cm, giving a **diameter of 71.3 to 72.9 mm** | [V] Law 4.1; diameter derived (c/π) |
| Air density / viscosity | 1.225 kg/m³; 1.8e-5 kg/(m·s) | [V] [Cambridge review](https://www.cambridge.org/core/product/389B2E66A420FF51FAB3EC2186AFE0AE/core-reader) |
| Fast bowling release speed | about 27 to 45 m/s (60 to 100 mph) | [V] Cambridge review |
| Reynolds number at about 85 mph | 1.8e5 | [V] Cambridge review |
| Swing coefficient C_S | New ball, conventional: about 0.25 to 0.35<br>Old ball, conventional: about 0.1 to 0.45<br>Reverse: about -0.05 to -0.4 | [V] Cambridge review |
| C_S distribution in Test cricket, first over (6,982 deliveries) | 44% \|C_S\|<0.1, 41% 0.1 to 0.3, 15% >0.3 | [V] Cambridge review |
| C_S distribution at 40 to 80 overs (99,913 deliveries) | 53% \|C_S\|<0.1, 43% 0.1 to 0.3, 4% >0.3 | [V] Cambridge review |
| Swing magnitude example | C_S = 0.3 at about 85 mph, bouncing 15 m from release, gives about **0.52 m** lateral swing | [V] Cambridge review |
| Drag coefficient C_D | **Not verified.** Used balls have higher C_D due to roughness and wear [V](https://me.buet.ac.bd/public/old/icme/icme2007/Proceedings/PDF/ICME07-FL-17.pdf) (snippet). [A] Commonly cited about 0.4 to 0.5 at play Reynolds numbers; treat it as a fit parameter | Partial |
| Speed loss in flight | **Not verified for cricket.**<br>- [V] Baseball analogue: about 10.7% from release to plate at 86 to 100 mph, rising to 12% at 100 mph [V](https://www.baseballprospectus.com/?p=6291)<br>- [A] Cricket travels about 20 m vs 18.4 m for baseball, so about 10 to 15% total release-to-batter, including the bounce, is plausible but unverified | Unverified |
| Speed loss at bounce | **Not verified.**<br>- Canberra Times explainer says the bounce removes about 30 to 40% (journalistic, not tracking data) [V](https://www.canberratimes.com.au/national/act/ask-fuzzy-howzat-for-serious-skill-20170119-gtu5m0.html)<br>- Steeper impacts slow the ball more (qualitative) [V](https://www.espn.com/cricket/story/_/id/45785074/how-bumrah-does-does)<br>- Cambridge lab study: bounce height varied up to 22.8% with pitch condition [V](https://www-geo.eng.cam.ac.uk/sites/default/files/howard.pdf)<br>- [A] Treat the coefficient of restitution and horizontal speed retention as per-pitch fit parameters | Unverified |
| Release height | **Not verified.** [A] About 2.0 to 2.3 m for adult pace bowlers | Unverified |
| Speed gun reading | Release speed is what broadcasters quote [A] | Unverified |

---

## 6. Recommendation for Flipper

All points in this section are [A] (evidence-based inference) unless they cite a source.

### 6.1 Detector
1. **Use a WASB-style multi-frame heatmap network as the primary detector.**
   - It is MIT licensed, about 1.5M params, and takes 3 frames at 288x512 [V](https://github.com/nttcom/WASB-SBDT), [V](https://arxiv.org/html/2311.05237).
   - It had the best F1 on all 5 benchmarks, including tennis at 95.6. Tennis is the closest analogue: a small, fast ball on a large court.
   - Its small size makes WebGPU feasible.
2. **Treat TrackNetV3 (MIT) as the alternative.**
   - Its background-estimation idea suits a static tripod behind the bowler very well.
   - Its rectification and inpainting module is a good model for gap filling.
3. **Optionally add TrackNetV4-style frame-difference attention.** Verify the code licence first. Its dataset is research-only, so do not train on it for a commercial product.
4. **Avoid Ultralytics YOLO (AGPL-3.0)** [V](https://www.ultralytics.com/license).
   - If a single-frame detector is wanted for stumps, crease or bowler detection, use YOLOX, D-FINE or RT-DETR, all Apache-2.0 per the sources above; confirm their LICENSE files first.
   - Single-frame detectors are weak on a motion-blurred ball (YOLOv7 F1 68% vs TrackNetV3 98.6% on shuttlecock) [V](https://github.com/qaz812345/TrackNetV3).
5. **Pipeline:**
   - Decode the clip.
   - Run cheap frame-difference motion gating to find the delivery window.
   - Run the heatmap net over that window only, at high fps.
   - Link detections into a track and reject outliers (Kalman filter or RANSAC on a parabola).
   - Run a physics fit.
   - Train in PyTorch and export to ONNX (onnxruntime-web WebGPU, with WASM fallback) or TFLite (LiteRT.js).
6. **Data:**
   - Pretrain on tennis and badminton heatmap data. Check those datasets' licences.
   - Fine-tune on in-house behind-the-bowler cricket clips. No suitable public cricket set was found; the Roboflow sets are small and of unknown viewpoint.

### 6.2 What one camera behind the bowler can and cannot measure

**Realistically reliable** (after calibration):
- **Pitching point (line and length).** The bounce is a point on the known ground plane.
  - Calibrate by homography using the stumps at both ends (71.12 cm tall, 22.86 cm wide), the creases (1.22 m popping, 2.64 m return-crease spacing) and the 20.12 m length.
  - Add user taps on the stump bases and crease corners for robustness.
- **Line at the stumps / arrival position**, within the limits of the 2D track.
- **Average speed**, from frame-timestamped track points between release and bounce, mapped through the ground-plane fit.
  - Use the device's real per-frame timestamps; phone video frame rates vary.
  - Ludimos's 15 to 20 km/h bias shows how calibration errors propagate [V](https://apps.apple.com/app/id1502154672).
- **Gross deviation after the bounce** (seam or spin direction) and **gross swing direction**.

**Marginal** (report with uncertainty or as relative values):
- **Release speed.** The ball is near the bowler's hand and depth is poorly constrained.
  - Fit a drag-plus-gravity model and extrapolate back to release.
  - Do not claim radar-grade accuracy.
- **Swing magnitude in cm.** It is typically small, below 0.5 m over 15 m [V](https://www.cambridge.org/core/product/389B2E66A420FF51FAB3EC2186AFE0AE/core-reader), and partly confounded with depth from a behind-the-bowler view.
- **Bounce height and post-bounce speed.**

**Not reliable:**
- **Spin rate (revs).** A 71 to 73 mm ball spans only a few pixels and the seam is unresolved at 30 to 120 fps. The HackerNoon authors reached the same conclusion at 60 fps [V](https://hackernoon.com/we-built-a-cricket-speed-gun-from-a-phone-camera-and-got-the-physics-wrong).
- **Hawk-Eye-style LBW projection** with stated mm accuracy. Hawk-Eye uses six or more cameras.
- **Absolute depth from ball size.** It is too few pixels at range [V](https://arxiv.org/html/2506.05763v1).

### 6.3 Frame-rate guidance
- At 130 km/h (36 m/s), the ball moves about **1.2 m per frame at 30 fps**, 0.3 m at 120 fps and 0.15 m at 240 fps (simple arithmetic).
- Use 120 to 240 fps for the bounce point and speed. 30 fps only supports coarse line and length.
- Fulltrack ships with 120 fps [V](https://apps.apple.com/us/app/fulltrack-ai/id1568524044).

### 6.4 Open items to verify next
1. Licence files for RT-DETR, D-FINE, YOLOX and the TrackNetV4 code.
2. Licences for the TrackNet tennis and shuttlecock datasets.
3. Cricket C_D, coefficient of restitution and speed-loss data from a peer-reviewed or Hawk-Eye source. Start with the Bristol "analysis cricket ball" abstract [link](https://people.maths.bris.ac.uk/~marp/abstracts/analysis-cricket-ball.pdf).
4. The PeerJ 3402 single-smartphone LBW preprint.
5. CrickRoo's correct name or link.
6. MediaPipe; on-device benchmarks of WASB in onnxruntime-web WebGPU on mid-range Android and iPhone.
