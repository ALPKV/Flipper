import { BlobSource, CustomSource, type Source } from "mediabunny";

const SMALL = 64 * 1024, NEAR = 256 * 1024;
/** Largest single read, and how much is kept: a clip's picture and then its sound are read from the same bytes. */
const LARGE = 2 * 1024 * 1024, KEEP = 12 * 1024 * 1024;

/** Safari, and every browser on an iPhone or iPad. Works in workers, where `navigator.vendor` is missing. */
export const isWebKit = (agent: string) =>
  /\b(iPhone|iPad|iPod)\b/.test(agent) || (/AppleWebKit/.test(agent) && !/Chrome|Chromium/.test(agent));

/**
 * Reads byte ranges of a recording, looking further ahead the longer reading stays in order, and
 * going back to small reads after a jump.
 */
export function readAhead(file: Blob, large = LARGE): (start: number, end: number) => Promise<Uint8Array> {
  type Block = { start: number; end: number; data: Promise<Uint8Array> };
  const blocks: Block[] = [];
  let size = SMALL;
  return async (start, end) => {
    let block = blocks.find((b) => start >= b.start && end <= b.end);
    if (!block) {
      const last = blocks.at(-1);
      size = last && start >= last.start && start <= last.end + NEAR ? Math.min(large, size * 4) : SMALL;
      const stop = Math.min(file.size, Math.max(end, start + size));
      block = { start, end: stop, data: file.slice(start, stop).arrayBuffer().then((b) => new Uint8Array(b)) };
      blocks.push(block);
      let held = blocks.reduce((n, b) => n + b.end - b.start, 0);
      while (blocks.length > 1 && held > KEEP) { const old = blocks.shift()!; held -= old.end - old.start; }
    }
    const { start: from, data } = block;
    return (await data).subarray(start - from, end - from);
  };
}

/**
 * The recording as input for Mediabunny. Its own reader streams the file, which is fastest, except on
 * Safari: there it avoids streams because of browser bugs and takes about 200 KB at a time, which
 * means thousands of round trips over a session. `readAhead` uses the same safe call for far fewer.
 */
export const fileSource = (file: Blob): Source => isWebKit(navigator.userAgent)
  ? new CustomSource({ getSize: () => file.size, read: readAhead(file), maxCacheSize: 1024 * 1024 })
  : new BlobSource(file);
