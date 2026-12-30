import { ALL_FORMATS, AudioSampleSink, Input } from "mediabunny";
import { HOP, WINDOW, impactFeatures, impactsFrom, refineContact, type Features } from "../tracking/hits";
import { fileSource } from "./file-source.ts";
import { mixInto } from "./resample";

/** Frames [from, to) of the recording's sound, out of `samples` samples in total. */
export type SoundPart = { file: File; sampleRate: number; samples: number; from: number; to: number };
export type PartResult = { features: Features; pcm: Int16Array<ArrayBuffer>; origin: number; heard: boolean };

/** Compressed sound needs the blocks before a cut to decode the first one after it properly. */
const LEAD_IN = 0.25;

/** Reads, decodes and measures one share of the sound. */
async function scanPart({ file, sampleRate, samples, from, to }: SoundPart, progress: (p: number) => void): Promise<PartResult> {
  // One frame early, because each frame is measured against the one before it.
  const first = Math.max(0, from - 1), origin = first * HOP;
  const end = Math.min(samples, (to - 1) * HOP + WINDOW);
  const pcm = new Int16Array(Math.max(0, end - origin));
  const input = new Input({ formats: ALL_FORMATS, source: fileSource(file) });
  let heard = false;
  try {
    const track = await input.getPrimaryAudioTrack();
    if (!track || !(await track.canDecode())) throw new Error("No supported audio decoder.");
    const a = origin / sampleRate, b = end / sampleRate;
    const start = from === 0 ? undefined : a - LEAD_IN;
    let told = 0;
    for await (const sample of new AudioSampleSink(track).samples(start, b)) {
      heard = true;
      const channels = Array.from({ length: sample.numberOfChannels }, (_, planeIndex) => {
        const data = new Float32Array(sample.numberOfFrames);
        sample.copyTo(data, { planeIndex, format: "f32-planar" });
        return data;
      });
      mixInto(pcm, origin, sampleRate, channels, sample.sampleRate, sample.timestamp);
      const p = (sample.timestamp - a) / (b - a);
      sample.close();
      if (p - told > 0.01) { told = p; progress(p * 0.8); }
    }
  } finally { input.dispose(); }
  const all = await impactFeatures(pcm, sampleRate, (p) => progress(0.8 + p * 0.2));
  const cut = (x: Float64Array<ArrayBuffer>) => x.slice(from - first, to - first);
  return { features: { flux: cut(all.flux), hi: cut(all.hi), lo: cut(all.lo) }, pcm, origin, heard };
}

type Job = { part: SoundPart } | { pcm: Int16Array<ArrayBuffer>; sampleRate: number; features?: Features };

// Decoding, FFT and speech features belong off the UI thread, especially for long phone recordings.
self.onmessage = async (event: MessageEvent<Job>) => {
  const post = self.postMessage.bind(self) as (message: unknown, transfer?: Transferable[]) => void;
  const progress = (p: number) => post({ progress: p });
  try {
    if ("part" in event.data) {
      const result = await scanPart(event.data.part, progress);
      const { flux, hi, lo } = result.features;
      post({ result }, [flux.buffer, hi.buffer, lo.buffer, result.pcm.buffer]);
      return;
    }
    const { pcm, sampleRate } = event.data;
    const features = event.data.features ?? (await impactFeatures(pcm, sampleRate, progress));
    post({ sounds: impactsFrom(features, pcm, sampleRate).map((e) => ({ ...e, t: refineContact(pcm, sampleRate, e.t) })) });
  } catch (err) {
    post({ error: err instanceof Error ? err.message : "Audio scan failed." });
  }
};
