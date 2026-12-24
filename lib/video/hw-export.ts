import { ALL_FORMATS, AudioSampleSink, AudioSampleSource, BlobSource, BufferTarget, CanvasSource, Input, Mp4OutputFormat,
  Output, VideoSampleSink, canEncodeAudio, canEncodeVideo, type Source, type Target } from "mediabunny";
import type { ReelRange } from "./reel-ranges";

/**
 * The exact 720p export using the device's own video chip (WebCodecs) instead of the
 * software encoder. Same result as the old path: exact cuts, at most 720p and 30 fps,
 * 1.5 Mbit/s video and 96 kbit/s AAC sound, clips back to back. Throws `HardwareUnavailable`
 * when this browser cannot do it, so the caller can fall back to the software export.
 * The reel preview uses the same path at 480p and 700 kbit/s.
 */
export class HardwareUnavailable extends Error {}

const BITRATE = 1_500_000, PREVIEW_BITRATE = 700_000, AUDIO_BITRATE = 96_000, MAX_FPS = 30;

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
  signal?: AbortSignal, preview = false): Promise<Blob> {
  const target = new BufferTarget();
  await exportHardware(new BlobSource(file), clips, target, onProgress, signal, preview);
  if (!target.buffer) throw new Error("Export produced no file.");
  return new Blob([target.buffer], { type: "video/mp4" });
}

export async function exportHardware(source: Source, clips: ReelRange[], target: Target,
  onProgress: (f: number) => void = () => {}, signal?: AbortSignal, preview = false): Promise<void> {
  const bitrate = preview ? PREVIEW_BITRATE : BITRATE;
  const ranges = clips.filter((c) => Number.isFinite(c.start) && Number.isFinite(c.end) && c.start >= 0 && c.end > c.start);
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
    const total = ranges.reduce((n, r) => n + r.end - r.start, 0);
    let cursor = 0;
    try {
      for (const r of ranges) {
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
