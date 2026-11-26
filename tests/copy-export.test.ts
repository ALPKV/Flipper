import assert from "node:assert/strict";
import { test } from "node:test";
import { ALL_FORMATS, BufferSource, BufferTarget, EncodedAudioPacketSource, EncodedPacket, EncodedPacketSink, EncodedVideoPacketSource,
  Input, Mp4OutputFormat, Output } from "mediabunny";
import { clipPackets, exportCopyReel } from "../lib/video/copy-export.ts";

test("a copied clip keeps every frame up to the last one shown before its end, even with reordered frames", () => {
  // Decode order with a reordered (B) frame: I0 P3 B1 B2 | P6 B4 B5 ...
  const run = [0, 3, 1, 2, 6, 4, 5].map((t) => ({ timestamp: t / 10 }));
  assert.deepEqual(clipPackets(run, 0.25).map((p) => p.timestamp * 10), [0, 3, 1, 2]);
  assert.deepEqual(clipPackets(run, 0.45).map((p) => p.timestamp * 10), [0, 3, 1, 2, 6, 4]);
  assert.deepEqual(clipPackets([{ timestamp: 1 }], 0.5), []);
});

/**
 * Builds a 20-second MP4 without any encoder: placeholder packet bytes are enough because copying
 * never decodes. 30 fps video with a keyframe every second, AAC-like audio every 1024/44100 s.
 */
async function fakeRecording(): Promise<ArrayBuffer> {
  const output = new Output({ format: new Mp4OutputFormat({ fastStart: "in-memory" }), target: new BufferTarget() });
  const vs = new EncodedVideoPacketSource("avc"), as = new EncodedAudioPacketSource("aac");
  output.addVideoTrack(vs); output.addAudioTrack(as);
  await output.start();
  const vcfg = { codec: "avc1.42001f", codedWidth: 320, codedHeight: 240, description: new Uint8Array([1, 66, 0, 31, 255, 225, 0, 0, 1, 0, 0]) };
  const acfg = { codec: "mp4a.40.2", sampleRate: 44100, numberOfChannels: 1, description: new Uint8Array([18, 8]) };
  const aStep = 1024 / 44100;
  let a = 0;
  for (let i = 0; i < 600; i++) {
    const t = i / 30;
    while (a * aStep <= t) {
      await as.add(new EncodedPacket(new Uint8Array([a & 255, 1, 2]), "key", a * aStep, aStep), a === 0 ? { decoderConfig: acfg } : undefined);
      a++;
    }
    await vs.add(new EncodedPacket(new Uint8Array([i & 255, i >> 8, 7, 7]), i % 30 === 0 ? "key" : "delta", t, 1 / 30), i === 0 ? { decoderConfig: vcfg } : undefined);
  }
  await output.finalize();
  return (output.target as BufferTarget).buffer!;
}

test("fast export copies only the chosen clips, each from a keyframe, back to back with sound", async () => {
  const source = await fakeRecording();
  const target = new BufferTarget();
  const ranges = [{ start: 2.5, end: 4.0 }, { start: 10.2, end: 11.0 }, { start: 10.6, end: 12.4 }];
  const progress: number[] = [];
  const r = await exportCopyReel(new BufferSource(source), ranges, target, (p) => progress.push(p));
  assert.equal(r.clips, 3);
  assert.equal(r.audio, true);
  assert.deepEqual(progress, [1 / 3, 2 / 3, 1]);
  // Each clip starts on the keyframe at or before its start: 2.0 s, 10.0 s, 10.0 s.
  assert.ok(Math.abs(r.extraLeadIn - (0.5 + 0.2 + 0.6) / 3) < 1e-6);

  const out = new Input({ formats: ALL_FORMATS, source: new BufferSource(target.buffer!) });
  const vt = (await out.getPrimaryVideoTrack())!;
  const frames: { t: number; key: boolean; first: number }[] = [];
  for await (const p of new EncodedPacketSink(vt).packets()) frames.push({ t: p.timestamp, key: p.type === "key", first: p.data[0] + 256 * p.data[1] });
  // Clip lengths: 2.0-4.0 (60 frames), 10.0-11.0 (30), 10.0-12.4 (72) => 162 frames.
  assert.equal(frames.length, 60 + 30 + 72);
  // Every clip begins with a keyframe holding the original frame (frame index = source time * 30).
  const starts = [0, 60, 90];
  assert.deepEqual(starts.map((i) => frames[i].key), [true, true, true]);
  assert.deepEqual(starts.map((i) => frames[i].first), [60, 300, 300]);
  // Output time is continuous and starts at zero.
  assert.ok(Math.abs(frames[0].t) < 1e-6);
  for (let i = 1; i < frames.length; i++) assert.ok(frames[i].t > frames[i - 1].t - 1e-9, `time went backwards at ${i}`);
  assert.ok(Math.abs(r.seconds - (2.0 + 1.0 + 2.4)) < 0.05, `reel ${r.seconds}s`);
  out.dispose();
});

test("fast export refuses an empty selection and can be canceled", async () => {
  const source = await fakeRecording();
  await assert.rejects(exportCopyReel(new BufferSource(source), [], new BufferTarget()), /at least one clip/);
  const controller = new AbortController();
  controller.abort();
  await assert.rejects(exportCopyReel(new BufferSource(source), [{ start: 1, end: 2 }], new BufferTarget(), undefined, controller.signal), /Canceled/);
});
