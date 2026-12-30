export type ExportQuality = "auto" | "original" | "compact";
export type ExportPlan = { precise: boolean; estimatedBytes: number; fits: boolean; reason: string };

/** One video, not an automatic sequence of downloads. Conservative estimates, not guarantees. */
export function planExport(fileSize: number, duration: number, seconds: number, count: number,
  quality: ExportQuality, touch: boolean, hardware = false): ExportPlan {
  void fileSize;void duration;void quality;
  // Compact mode is bounded to 1.5 Mbit/s video + 96 Kbit/s audio, plus mux overhead.
  const compact = seconds * 210_000 + count * 4096;
  // Phones need the smaller budget only for the software engine, which holds several copies.
  const limit = touch ? (hardware ? 180e6 : 90e6) : 240e6;
  const precise = true;
  const estimatedBytes = compact;
  return { precise, estimatedBytes, fits: estimatedBytes <= limit,
    reason: "720p video / exact 30 fps cuts" };
}

/**
 * Largest original-quality reel held by the browser rather than written to a file. Where a save
 * dialog exists, bigger reels go straight to disk. Elsewhere this is the ceiling: browsers other
 * than Safari move large blobs to disk themselves, but an iPhone or iPad may close the tab. The
 * iPhone figure is an estimate, not a measurement: copying now needs about the reel's own size, where
 * the 500 MB allowed before could briefly need three times that.
 */
export function fastMemoryLimit(canPickFile: boolean, appleTouch: boolean): number {
  return canPickFile ? 500e6 : appleTouch ? 1000e6 : 1500e6;
}
