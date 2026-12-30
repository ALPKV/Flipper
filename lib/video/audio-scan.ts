"use client";

import { frameCount, type Features, type Sound } from "../tracking/hits";
import type { PartResult, SoundPart } from "./audio-worker";
import { splitFrames } from "../tracking/pose-tracker";

const SAMPLE_RATE = 16000;
type Reply = { progress?: number; result?: PartResult; sounds?: Sound[]; error?: string };

/** Sharing the sound between cores is not worth starting a worker for less than a minute each. */
export function soundWorkers(seconds: number, cores: number): number {
  return Math.max(1, Math.min(4, cores, Math.floor(seconds / 60)));
}

function start(signal: AbortSignal) {
  const worker = new Worker(new URL("./audio-worker.ts", import.meta.url), { type: "module" });
  return {
    stop: () => worker.terminate(),
    run: (job: unknown, transfer: Transferable[], onProgress: (p: number) => void = () => {}) => new Promise<Reply>((resolve, reject) => {
      const abort = () => { worker.terminate(); reject(new DOMException("Canceled", "AbortError")); };
      if (signal.aborted) return abort();
      signal.addEventListener("abort", abort, { once: true });
      const done = () => signal.removeEventListener("abort", abort);
      worker.onmessage = ({ data }: MessageEvent<Reply>) => {
        if (data.progress != null) return onProgress(data.progress);
        done();
        if (data.error) reject(new Error(data.error)); else resolve(data);
      };
      worker.onerror = () => { done(); reject(new Error("Audio scan stopped. Try opening the video again.")); };
      worker.postMessage(job, transfer);
    }),
  };
}

/** Finds the sounds in audio that has already been decoded. */
export async function findSounds(pcm: Int16Array<ArrayBuffer>, sampleRate: number, signal: AbortSignal, progress: (p: number) => void): Promise<Sound[]> {
  const worker = start(signal);
  try { return (await worker.run({ pcm, sampleRate }, [pcm.buffer], progress)).sounds!; }
  finally { worker.stop(); }
}

/**
 * Reads the sound of a recording and finds every impact in it. Each worker reads, decodes and
 * measures its own stretch; the measurements are then joined and judged as a whole, so the result is
 * the same as going through the recording in one pass.
 */
export async function scanSound(file: File, duration: number, signal: AbortSignal, progress: (p: number) => void): Promise<Sound[]> {
  const samples = Math.ceil(duration * SAMPLE_RATE), frames = frameCount(samples);
  if (!frames) throw new Error("No readable audio.");
  const parts = splitFrames(frames, soundWorkers(duration, navigator.hardwareConcurrency || 2));
  const workers = parts.map(() => start(signal));
  try {
    const done = parts.map(() => 0);
    const pcm = new Int16Array(samples);
    const features: Features = { flux: new Float64Array(frames), hi: new Float64Array(frames), lo: new Float64Array(frames) };
    let heard = false;
    await Promise.all(parts.map(async ({ from, to }, i) => {
      const part: SoundPart = { file, sampleRate: SAMPLE_RATE, samples, from, to };
      const { result } = await workers[i].run({ part }, [], (p) => { done[i] = p; progress(0.95 * done.reduce((a, b) => a + b, 0) / parts.length); });
      heard ||= result!.heard;
      pcm.set(result!.pcm, result!.origin);
      for (const key of ["flux", "hi", "lo"] as const) features[key].set(result!.features[key], from);
    }));
    if (!heard) throw new Error("No readable audio.");
    const transfer = [pcm.buffer, features.flux.buffer, features.hi.buffer, features.lo.buffer];
    return (await workers[0].run({ pcm, sampleRate: SAMPLE_RATE, features }, transfer)).sounds!;
  } finally { for (const worker of workers) worker.stop(); }
}
