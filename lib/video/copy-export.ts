import { ALL_FORMATS, EncodedAudioPacketSource, EncodedPacketSink, EncodedVideoPacketSource, Input, Mp4OutputFormat, Output,
  type EncodedPacket, type Source, type Target } from "mediabunny";
import type { ReelRange } from "./reel-ranges";

/**
 * "Original quality, fast": builds the reel by COPYING the recording's own compressed video and
 * audio, without decoding or re-encoding. Only the bytes of the selected clips are read, so it
 * works on very large recordings and takes seconds.
 *
 * A copied clip must start on a keyframe (iPhone video has one about every second), so each clip
 * starts up to that much earlier than asked, and it ends after the last frame needed to show its
 * requested end. Exact cuts remain available through the 720p export.
 */

export type CopyProgress = (fraction: number) => void;

/** Packets of one clip in decode order: from its keyframe through the last frame shown before `end`. */
export function clipPackets<P extends { timestamp: number }>(fromKey: P[], end: number): P[] {
  let last = -1;
  for (let i = 0; i < fromKey.length; i++) if (fromKey[i].timestamp < end) last = i;
  // Everything up to the last frame displayed before `end` is kept, including any later-displayed
  // reference frames that precede it in decode order.
  return fromKey.slice(0, last + 1);
}

export async function exportCopyReel(
  source: Source, ranges: ReelRange[], target: Target,
  onProgress: CopyProgress = () => {}, signal?: AbortSignal,
): Promise<{ seconds: number; clips: number; extraLeadIn: number; audio: boolean }> {
  if (!ranges.length) throw new Error("Choose at least one clip.");
  const input = new Input({ formats: ALL_FORMATS, source });
  try {
    const vt = await input.getPrimaryVideoTrack();
    if (!vt || !vt.codec) throw new Error("No readable video track was found.");
    const at = await input.getPrimaryAudioTrack();
    const vcfg = await vt.getDecoderConfig();
    const acfg = at?.codec ? await at.getDecoderConfig() : null;
    if (!vcfg) throw new Error("This video's format cannot be copied. Use the 720p export instead.");
    const output = new Output({ format: new Mp4OutputFormat({ fastStart: false }), target });
    const vs = new EncodedVideoPacketSource(vt.codec);
    output.addVideoTrack(vs, { rotation: vt.rotation });
    const as = at?.codec && acfg ? new EncodedAudioPacketSource(at.codec) : null;
    if (as) output.addAudioTrack(as);
    await output.start();
    const vsink = new EncodedPacketSink(vt), asink = at && as ? new EncodedPacketSink(at) : null;
    let cursor = 0, firstV = true, firstA = true, extra = 0;
    for (let i = 0; i < ranges.length; i++) {
      if (signal?.aborted) { await output.cancel(); throw new DOMException("Canceled", "AbortError"); }
      const r = ranges[i];
      const key = await vsink.getKeyPacket(r.start) ?? await vsink.getFirstPacket();
      if (!key) continue;
      const start = key.timestamp;
      extra += Math.max(0, r.start - start);
      // Read from the keyframe until the first keyframe at or after the requested end.
      const run: EncodedPacket[] = [];
      for await (const p of vsink.packets(key)) {
        if (run.length && p.type === "key" && p.timestamp >= r.end) break;
        run.push(p);
      }
      const video = clipPackets(run, r.end);
      if (!video.length) continue;
      const stop = Math.max(...video.map((p) => p.timestamp + p.duration));
      const audio: EncodedPacket[] = [];
      if (asink) {
        const a0 = await asink.getPacket(start) ?? await asink.getFirstPacket();
        if (a0) for await (const p of asink.packets(a0)) { if (p.timestamp >= stop) break; if (p.timestamp >= start) audio.push(p); }
      }
      // Interleave by time so the file is written in order.
      let a = 0;
      const shift = (p: EncodedPacket) => p.clone({ timestamp: Math.max(0, p.timestamp - start + cursor) });
      for (const p of video) {
        while (as && a < audio.length && audio[a].timestamp <= p.timestamp) {
          await as.add(shift(audio[a++]), firstA ? { decoderConfig: acfg! } : undefined); firstA = false;
        }
        await vs.add(shift(p), firstV ? { decoderConfig: vcfg } : undefined); firstV = false;
      }
      while (as && a < audio.length) { await as.add(shift(audio[a++]), firstA ? { decoderConfig: acfg! } : undefined); firstA = false; }
      // The next clip starts after both this clip's last frame and its last sound packet.
      const audioEnd = audio.length ? audio[audio.length - 1].timestamp + audio[audio.length - 1].duration : stop;
      cursor += Math.max(stop, audioEnd) - start;
      onProgress((i + 1) / ranges.length);
    }
    await output.finalize();
    return { seconds: cursor, clips: ranges.length, extraLeadIn: extra / ranges.length, audio: !!as };
  } finally {
    input.dispose();
  }
}
