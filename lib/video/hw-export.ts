import { ALL_FORMATS, AudioSample, AudioSampleSink, AudioSampleSource, BlobSource, BufferTarget, CanvasSource, Input, Mp4OutputFormat,
  Output, VideoSampleSink, canEncodeAudio, canEncodeVideo, type Source, type Target } from "mediabunny";
import type { ReelRange } from "./reel-ranges";

/**
 * The exact 720p export using the device's own video chip (WebCodecs) instead of the
 * software encoder. Same result as the old path: exact cuts, at most 720p and 30 fps,
 * 1.5 Mbit/s video and 96 kbit/s AAC sound, clips back to back. Throws `HardwareUnavailable`
 * when this browser cannot do it, so the caller can fall back to the software export.
 * The reel preview uses the same path at 480p and 700 kbit/s. Beat reels pass `frameCounts`: each
 * clip then fills exactly that many 30 fps frames, with sound cut to the same grid.
 */
export class HardwareUnavailable extends Error {}

const BITRATE = 1_500_000, PREVIEW_BITRATE = 700_000, AUDIO_BITRATE = 96_000, MAX_FPS = 30;

export type HardwareOptions = { preview?: boolean; frameCounts?: number[] };

/**
 * Source time shown by each 30 fps frame of a beat slot. Times before the first or past the last
 * frame of the recording are held on that frame, so edge clips still fill their slot.
 */
export function slotTimes(clip: ReelRange, frames: number, firstTimestamp = 0): number[] {
  const from = clip.start - (clip.padBefore ?? 0);
  // 1 ms late, so a frame whose stored time was rounded up is not missed for the one before it.
  return Array.from({ length: frames }, (_, k) => Math.max(firstTimestamp, from + k / MAX_FPS + 1e-3));
}

export function hardwareExportPossible(): boolean {
  return typeof window !== "undefined" && "VideoEncoder" in window && "VideoDecoder" in window
    && "AudioEncoder" in window && "AudioDecoder" in window && typeof OffscreenCanvas !== "undefined";
}

/** Fit inside 1280x720 (or 720x1280), never upscaling, with even sides. */
export function fit720(w: number, h: number): { w: number; h: number } {
  return fitWithin(w, h, 1280, 720);
}

/** The preview's size: inside 854x480 (or 480x854). */
export function fit480(w: number, h: number): { w: number; h: number } {
  return fitWithin(w, h, 854, 480);
}

function fitWithin(w: number, h: number, long: number, short: number): { w: number; h: number } {
  const s = Math.min(1, (w >= h ? long : short) / w, (w >= h ? short : long) / h);
  const even = (n: number) => Math.max(2, 2 * Math.round((n * s) / 2));
  return { w: even(w), h: even(h) };
}

export async function exportReelHardware(file: File, clips: ReelRange[], onProgress?: (f: number) => void,
  signal?: AbortSignal, options: HardwareOptions = {}): Promise<Blob> {
  const target = new BufferTarget();
  await exportHardware(new BlobSource(file), clips, target, onProgress, signal, options);
  if (!target.buffer) throw new Error("Export produced no file.");
  return new Blob([target.buffer], { type: "video/mp4" });
}

export async function exportHardware(source: Source, clips: ReelRange[], target: Target,
  onProgress: (f: number) => void = () => {}, signal?: AbortSignal, { preview = false, frameCounts }: HardwareOptions = {}): Promise<void> {
  const bitrate = preview ? PREVIEW_BITRATE : BITRATE;
  const valid = (c: ReelRange) => Number.isFinite(c.start) && Number.isFinite(c.end) && c.start >= 0 && c.end > c.start;
  // A beat reel never drops a clip: that would shift every later hit off its beat.
  if (frameCounts && (frameCounts.length !== clips.length || !clips.every(valid) || frameCounts.some((n) => !Number.isInteger(n) || n <= 0)))
    throw new Error("Invalid beat timing.");
  const ranges = clips.filter(valid);
  if (!ranges.length) throw new Error("Select at least one clip to export.");
  const input = new Input({ formats: ALL_FORMATS, source });
  const aborted = () => { if (signal?.aborted) throw new DOMException("Video processing canceled.", "AbortError"); };
  try {
    const vt = await input.getPrimaryVideoTrack();
    if (!vt || !(await vt.canDecode())) throw new HardwareUnavailable("Cannot decode this video here.");
    const at = await input.getPrimaryAudioTrack();
    const audioOk = !!at && (await at.canDecode())
      && await canEncodeAudio("aac", { numberOfChannels: at.numberOfChannels, sampleRate: at.sampleRate, bitrate: AUDIO_BITRATE });
    if (at && !audioOk) throw new HardwareUnavailable("Cannot encode AAC sound here.");
    const size = (preview ? fit480 : fit720)(vt.displayWidth, vt.displayHeight);
    if (!(await canEncodeVideo("avc", { width: size.w, height: size.h, bitrate })))
      throw new HardwareUnavailable("Cannot encode H.264 here.");

    const canvas = new OffscreenCanvas(size.w, size.h);
    const ctx = canvas.getContext("2d");
    if (!ctx) throw new HardwareUnavailable("Cannot draw video frames here.");
    const output = new Output({ format: new Mp4OutputFormat({ fastStart: "in-memory" }), target });
    const vs = new CanvasSource(canvas, { codec: "avc", bitrate, hardwareAcceleration: "prefer-hardware", keyFrameInterval: 2 });
    output.addVideoTrack(vs, { frameRate: MAX_FPS });
    const as = at && audioOk ? new AudioSampleSource({ codec: "aac", bitrate: AUDIO_BITRATE }) : null;
    if (as) output.addAudioTrack(as);
    await output.start();

    const vsink = new VideoSampleSink(vt), asink = at && as ? new AudioSampleSink(at) : null;
    const total = frameCounts ? frameCounts.reduce((n, v) => n + v, 0) / MAX_FPS : ranges.reduce((n, r) => n + r.end - r.start, 0);
    let cursor = 0;
    try {
      if (frameCounts) {
        const first = await vt.getFirstTimestamp();
        // Hit times count from where the recording's tracks begin, which is not always 0 (messaging
        // apps often re-save video starting 20-40 ms in). Without this every hit lands that much late.
        const origin = Math.max(0, Math.min(first, at ? await at.getFirstTimestamp() : first));
        let done = 0; // frames written so far; all times come from this count, so nothing drifts
        for (let i = 0; i < ranges.length; i++) {
          const count = frameCounts[i];
          const clip = { ...ranges[i], start: ranges[i].start + origin, end: ranges[i].end + origin };
          let k = 0;
          for await (const sample of vsink.samplesAtTimestamps(slotTimes(clip, count, first))) {
            try {
              aborted();
              // No frame here (damaged spot): keep showing the previous one.
              if (sample) sample.draw(ctx, 0, 0, size.w, size.h);
              await vs.add((done + k) / MAX_FPS, 1 / MAX_FPS);
              k++;
              onProgress(Math.min(0.99, (done + k) / MAX_FPS / total));
            } finally { sample?.close(); }
          }
          if (k !== count) throw new HardwareUnavailable("Could not read every frame of a beat clip.");
          if (at && asink && as) {
            const part = await slotAudio(asink, at.sampleRate, at.numberOfChannels, clip, done, count, aborted);
            await as.add(part);
            part.close();
          }
          done += count;
        }
      } else for (const r of ranges) {
        const len = r.end - r.start;
        // Video: frames shown during [start, end), at most 30 per second, the last one held to the end.
        let pending: { t: number } | null = null, lastKept = -Infinity;
        for await (const sample of vsink.samples(r.start, r.end)) {
          try {
            aborted();
            const t = Math.max(0, sample.timestamp - r.start);
            if (t >= len) continue;
            if (pending && t < lastKept + 1 / MAX_FPS - 1e-3) continue;
            if (pending) await vs.add(cursor + pending.t, t - pending.t);
            sample.draw(ctx, 0, 0, size.w, size.h);
            pending = { t }; lastKept = t;
            onProgress(Math.min(0.99, (cursor + t) / total));
          } finally { sample.close(); }
        }
        if (pending) await vs.add(cursor + pending.t, len - pending.t);
        // Sound: trimmed to exactly the same span, so clips stay in sync however many there are.
        if (asink && as) {
          for await (const sample of asink.samples(r.start, r.end)) {
            try {
              aborted();
              const sr = sample.sampleRate;
              const from = Math.max(0, Math.round((r.start - sample.timestamp) * sr));
              const to = Math.min(sample.numberOfFrames, Math.round((r.end - sample.timestamp) * sr));
              if (to <= from) continue;
              const part = sample.trim(from, to);
              part.setTimestamp(cursor + Math.max(0, sample.timestamp + from / sr - r.start));
              await as.add(part);
              part.close();
            } finally { sample.close(); }
          }
        }
        cursor += len;
      }
      aborted();
      await output.finalize();
      onProgress(1);
    } catch (err) {
      await output.cancel().catch(() => {});
      throw err;
    }
  } finally {
    input.dispose();
  }
}

/** The sound of one beat slot: silence where the recording has none, otherwise exact to the sample. */
async function slotAudio(sink: AudioSampleSink, rate: number, channels: number, clip: ReelRange, startFrame: number,
  frames: number, aborted: () => void): Promise<AudioSample> {
  const begin = Math.round((startFrame * rate) / MAX_FPS);
  const length = Math.round(((startFrame + frames) * rate) / MAX_FPS) - begin;
  const data = new Float32Array(length * channels);
  const from = clip.start - (clip.padBefore ?? 0);
  for await (const sample of sink.samples(Math.max(0, from), from + frames / MAX_FPS)) {
    try {
      aborted();
      if (sample.sampleRate !== rate || sample.numberOfChannels !== channels)
        throw new HardwareUnavailable("The sound format changes during this recording.");
      const offset = Math.round((sample.timestamp - from) * rate);
      const skip = Math.max(0, -offset), to = Math.max(0, offset);
      const n = Math.min(sample.numberOfFrames - skip, length - to);
      if (n <= 0) continue;
      for (let c = 0; c < channels; c++)
        sample.copyTo(data.subarray(c * length + to, c * length + to + n), { planeIndex: c, format: "f32-planar", frameOffset: skip, frameCount: n });
    } finally { sample.close(); }
  }
  return new AudioSample({ data, format: "f32-planar", numberOfChannels: channels, sampleRate: rate, timestamp: begin / rate });
}
