# Speed on a 20-minute session

Measured 30 December 2026 through the real page (production build), from choosing the file to a
finished reel that has started loading in the player, with "Create highlights" pressed as soon as it was enabled.

- **Machine:** 4-core Intel Xeon 2.1 GHz cloud Linux container, 16 GB, no graphics chip.
- **Browser:** headless Chromium 159. "Phone" and "iPhone" are that same browser with a phone's screen,
  touch and user agent, and no save dialog. They run the phone code paths, **not phone hardware or Safari**.
- **Input: synthetic**, 20:00 long, 1080p30 test picture with noise, a keyframe each second, computer-made
  sound with 119 bat cracks plus thuds and voice-like bursts. No real footage was used.

| 20-minute input | Before (1392e11) | After |
| --- | --- | --- |
| Desktop, H.264, 1.99 GB, 162-163 clips: clips listed | 18.9-19.4 s | **4.2-4.3 s** |
| Same: reel ready (951 MB) | 24.9-25.8 s | **10.4-10.7 s** |
| Phone mode, same file | refused: over 1 GB | **9.0-9.1 s** |
| Phone mode, H.264, 0.93 GB | clips at 19 s, then no export button worked | not re-timed |
| iPhone mode, HEVC, 1.24 GB, 162 clips | refused by the same 1 GB limit (not run) | **9.9-10.1 s** |
| Desktop, constant noise, 668-669 clips (3.9 GB reel) | 39.7 s | 26.3 s |

| Stage (desktop, 1.99 GB) | Before | After |
| --- | --- | --- |
| Read, decode and resample the sound | 14.4-15.1 s | 3.8-3.9 s, including most of the next stage |
| Find the impacts | 4.3-4.5 s | 0.4 s left |
| Copy the clips into one MP4 | 5.9-6.3 s | 6.0-6.4 s |

## What changed

- The sound is read, decoded and measured in up to four workers, each on its own stretch, and judged as a whole.
  Same detections: identical times in the browser on the 20-minute file, and identical events on two sound tracks.
- One FFT now measures two frames, and the per-sample resampling no longer runs on the page's own thread.
- On Safari and iPhones the file is read in blocks of up to 2 MB instead of about 200 KB. In Chromium with that
  path forced, copying took 4.9 s instead of 11.7 s.
- Phones with WebCodecs are no longer limited to 1 GB.
- The limit for holding a fast reel had become 1,000 bytes; browsers without a save dialog could therefore never
  use the fast export by default. It is 1.5 GB there, 1 GB on iPhone/iPad, and 500 MB where a save dialog exists.
- Reels are collected in pieces instead of one growing buffer.

## Slower cases

- **Exact 720p** (and Beat sync) still re-encodes. Here it took 580 s for 162 clips, using the software engine,
  because this Chromium cannot encode AAC; other work ran at the same time for part of it. The hardware
  path could not be timed.
- **Browsers without `AudioDecoder`** (Safari before 26) use the software engine for sound and keep the 1 GB
  limit: 34 s to clips and 40 s to a reel on the 0.93 GB file in this container.

## Not proven on a phone

Time on real hardware; storage speed; heat; whether an iPhone tab survives a reel near 1 GB; Safari's own
decoding and playback; how long iOS takes to hand over a video picked from Photos (it may copy or convert it
first); sharing a reel this large to Photos. Slowing the page's thread six times gave 27.8 s, but that does not
slow the workers, so it is not a phone estimate.
