/**
 * Mixes one decoded block of sound to mono 16-bit at `sampleRate` and writes it where it belongs.
 * `pcm` holds the recording's samples from index `origin` on; anything outside it is ignored.
 */
export function mixInto(pcm: Int16Array, origin: number, sampleRate: number, channels: Float32Array[], rate: number, timestamp: number): void {
  const length = channels[0]?.length ?? 0;
  if (!length) return;
  const from = Math.max(origin, 0, Math.ceil(timestamp * sampleRate));
  const to = Math.min(origin + pcm.length, Math.ceil((timestamp + length / rate) * sampleRate));
  const count = channels.length, last = length - 1;
  for (let i = from; i < to; i++) {
    const pos = Math.max(0, (i / sampleRate - timestamp) * rate);
    const a = Math.min(last, Math.floor(pos)), b = Math.min(last, a + 1), f = pos - a;
    let value = 0;
    for (let c = 0; c < count; c++) { const x = channels[c]; value += x[a] + (x[b] - x[a]) * f; }
    pcm[i - origin] = Math.max(-32768, Math.min(32767, Math.round((value / count) * 32767)));
  }
}
