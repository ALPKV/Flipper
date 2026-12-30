/**
 * Collects a finished video as a list of Blobs instead of one growing buffer. A growing buffer needs
 * up to three times the video's size while it is being made; here the page itself only ever holds
 * the piece being written, and the browser is free to keep the rest wherever it likes.
 */
export class BlobParts {
  private parts: Blob[] = [];
  private size = 0;

  readonly writable = new WritableStream<{ type: "write"; data: Uint8Array<ArrayBuffer>; position: number }>({
    write: ({ data, position }) => this.write(data, position),
  });

  write(data: Uint8Array<ArrayBuffer>, position: number): void {
    if (position > this.size) throw new Error("The video was written out of order.");
    // Going back to fill in a length written earlier: replace just those bytes.
    let at = 0, from = 0;
    for (let i = 0; i < this.parts.length && from < data.length; i++) {
      const part = this.parts[i], offset = position + from - at;
      if (offset < part.size) {
        const n = Math.min(part.size - offset, data.length - from);
        this.parts[i] = new Blob([part.slice(0, offset), data.subarray(from, from + n), part.slice(offset + n)]);
        from += n;
      }
      at += part.size;
    }
    if (from < data.length) {
      this.parts.push(new Blob([data.subarray(from)]));
      this.size += data.length - from;
    }
  }

  blob(type: string): Blob { return new Blob(this.parts, { type }); }
}
