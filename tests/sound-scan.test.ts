import assert from "node:assert/strict";
import { test } from "node:test";
import { HOP, WINDOW, findImpacts, frameCount, impactFeatures, impactsFrom, type Features } from "../lib/tracking/hits.ts";
import { splitFrames } from "../lib/tracking/pose-tracker.ts";
import { mixInto } from "../lib/video/resample.ts";
import { isWebKit, readAhead } from "../lib/video/file-source.ts";
import { BlobParts } from "../lib/video/blob-target.ts";

/** Uneven noise with a sharp click every 1.7 s. */
function session(seconds: number, rate = 16000): Int16Array<ArrayBuffer> {
  let seed = 1;
  const random = () => ((seed = (seed * 16807) % 2147483647) / 2147483647) * 2 - 1;
  return Int16Array.from({ length: seconds * rate }, (_, i) => {
    const since = (i / rate) % 1.7;
    return 60 * random() * (1 + Math.sin(i / 9000)) + 15000 * random() * Math.exp(-since / 0.01);
  });
}

test("measuring the sound in separate shares finds exactly what one pass finds", async () => {
  const pcm = session(20), rate = 16000, frames = frameCount(pcm.length);
  const whole = await findImpacts(pcm, rate);
  assert.ok(whole.length >= 11);
  for (const count of [2, 3, 4]) {
    const joined: Features = { flux: new Float64Array(frames), hi: new Float64Array(frames), lo: new Float64Array(frames) };
    for (const { from, to } of splitFrames(frames, count)) {
      const first = Math.max(0, from - 1); // as in audio-worker.ts
      const part = await impactFeatures(pcm.subarray(first * HOP, (to - 1) * HOP + WINDOW), rate);
      for (const key of ["flux", "hi", "lo"] as const) joined[key].set(part[key].subarray(from - first, to - first), from);
    }
    const split = impactsFrom(joined, pcm, rate);
    assert.deepEqual(split.map((e) => e.t), whole.map((e) => e.t));
    split.forEach((e, i) => assert.ok(Math.abs(e.z - whole[i].z) < 1e-6 && Math.abs(e.levelDb - whole[i].levelDb) < 1e-6));
  }
});

test("a frame's band levels match a direct Fourier transform, for both frames of a pair", async () => {
  const pcm = session(1).subarray(0, WINDOW + HOP), { hi, lo } = await impactFeatures(pcm, 16000);
  assert.equal(hi.length, 2);
  const window = Array.from({ length: WINDOW }, (_, k) => 0.5 - 0.5 * Math.cos((2 * Math.PI * k) / WINDOW));
  const total = window.reduce((a, b) => a + b, 0);
  const band = (frame: number, a: number, b: number) => {
    let sum = 0;
    for (let k = a; k <= b; k++) {
      let re = 0, im = 0;
      for (let n = 0; n < WINDOW; n++) {
        const x = (pcm[frame * HOP + n] / 32768) * window[n], w = (2 * Math.PI * k * n) / WINDOW;
        re += x * Math.cos(w); im -= x * Math.sin(w);
      }
      sum += Math.hypot(re, im) / total;
    }
    return sum;
  };
  for (const f of [0, 1]) {
    assert.ok(Math.abs(hi[f] - band(f, 48, 240)) < 1e-9);
    assert.ok(Math.abs(lo[f] - band(f, 3, 26)) < 1e-9);
  }
});

test("a share of the sound is mixed to the same samples as the whole", () => {
  const rate = 48000, block = 1024, whole = new Int16Array(16000), part = new Int16Array(5000);
  for (let b = 0; b * block < rate; b++) {
    const channels = [0, 1].map((c) => Float32Array.from({ length: block }, (_, i) => Math.sin((b * block + i) / (20 + c * 7)) * 0.9));
    mixInto(whole, 0, 16000, channels, rate, (b * block) / rate);
    mixInto(part, 6000, 16000, channels, rate, (b * block) / rate);
  }
  assert.ok(whole.some((v) => v > 10000));
  assert.deepEqual(part, whole.slice(6000, 11000));
});

test("reading ahead returns the right bytes in few reads, and stays small when jumping around", async () => {
  const bytes = Uint8Array.from({ length: 3_000_000 }, (_, i) => (i * 7 + (i >> 8)) & 255);
  let reads = 0, total = 0;
  const file = { size: bytes.length, slice: (a: number, b: number) => { reads++; total += b - a; return new Blob([bytes.subarray(a, b)]); } } as unknown as Blob;
  const read = readAhead(file);
  for (let at = 0; at + 300 < bytes.length; at += 35_000) assert.deepEqual(await read(at, at + 300), bytes.slice(at, at + 300));
  assert.ok(reads <= 8, `${reads} reads in order`);
  assert.deepEqual(await read(bytes.length - 10, bytes.length), bytes.slice(-10));
  reads = total = 0;
  const jumpy = readAhead(file);
  for (const at of [2_500_000, 100, 1_500_000]) assert.deepEqual(await jumpy(at, at + 50), bytes.slice(at, at + 50));
  assert.equal(reads, 3);
  assert.ok(total <= 3 * 65_536);
  // A single request larger than any block is still served whole.
  assert.deepEqual(await readAhead(file, 1000)(10, 900_000), bytes.slice(10, 900_000));
});

test("a video collected in pieces can have earlier bytes filled in later", async () => {
  const parts = new BlobParts(), bytes = (...n: number[]) => new Uint8Array(n);
  parts.write(bytes(0, 0, 0, 4), 0);
  parts.write(bytes(5, 6, 7), 4);
  parts.write(bytes(9, 9), 1);
  parts.write(bytes(8, 8, 8), 3); // across two pieces
  parts.write(bytes(1, 2), 6); // over the end
  assert.deepEqual([...new Uint8Array(await parts.blob("video/mp4").arrayBuffer())], [0, 9, 9, 8, 8, 8, 1, 2]);
  assert.throws(() => parts.write(bytes(1), 20), /out of order/);
});

test("only Safari and iPhone browsers use the read-ahead reader", () => {
  const kit = "AppleWebKit/605.1.15 (KHTML, like Gecko)";
  assert.equal(isWebKit(`Mozilla/5.0 (iPhone; CPU iPhone OS 26_1 like Mac OS X) ${kit} Version/26.1 Mobile/15E148 Safari/604.1`), true);
  assert.equal(isWebKit(`Mozilla/5.0 (iPhone; CPU iPhone OS 26_1 like Mac OS X) ${kit} CriOS/143.0 Mobile/15E148 Safari/604.1`), true);
  assert.equal(isWebKit(`Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) ${kit} Version/26.1 Safari/605.1.15`), true);
  assert.equal(isWebKit("Mozilla/5.0 (Linux; Android 16) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/143.0 Mobile Safari/537.36"), false);
  assert.equal(isWebKit("Mozilla/5.0 (Windows NT 10.0; rv:146.0) Gecko/20100101 Firefox/146.0"), false);
});
