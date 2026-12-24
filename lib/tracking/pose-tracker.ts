import { bowlingActions, followThroughActions, type BodyFrame, type Joint, type PoseAction } from "./pose-actions.ts";

/** Numbers kept per person: 8 joints (shoulders, elbows, wrists, hips) of x, y, visibility. */
export const PERSON = 24;

/**
 * Follows each person from frame to frame and collects their bowling actions. Frames must be
 * added in time order; it does not matter which worker found the bodies in them.
 */
export class PoseTracker {
  readonly events: PoseAction[] = [];
  readonly observed: number[] = [];
  withPose = 0;
  private last = -Infinity;
  private nextId = 1;
  private histories = new Map<number, BodyFrame[]>();
  private identities = new Map<number, { x: number; y: number; size: number; t: number }>();
  private aspect: number;
  private factor: number;

  constructor(aspect: number, factor = 1) { this.aspect = aspect; this.factor = factor; }

  /** `people` holds PERSON numbers for each body found in the frame. */
  add(t: number, people: ArrayLike<number>): void {
    if (t <= this.last) return;
    this.last = t;
    this.observed.push(t);
    if (people.length) this.withPose++;
    const { factor, identities, histories, events } = this;
    const assigned = new Set<number>();
    for (let p = 0; p + PERSON <= people.length; p += PERSON) {
      const joints: Joint[] = Array.from({ length: 8 }, (_, i) => ({ x: people[p + 3 * i], y: people[p + 3 * i + 1], visibility: people[p + 3 * i + 2] }));
      const x = (joints[6].x + joints[7].x) / 2, y = (joints[6].y + joints[7].y) / 2;
      const size = Math.hypot(x - (joints[0].x + joints[1].x) / 2, y - (joints[0].y + joints[1].y) / 2);
      let id = -1, cost = Infinity;
      for (const [candidate, old] of identities) {
        if (assigned.has(candidate) || (t - old.t) / factor > .6) continue;
        const jump = Math.hypot(x - old.x, y - old.y), ratio = Math.abs(Math.log(size / old.size));
        if (jump > .22 || ratio > .5) continue;
        const distance = jump + .15 * ratio;
        if (distance < cost) { cost = distance; id = candidate; }
      }
      if (id < 0) id = this.nextId++;
      assigned.add(id); identities.set(id, { x, y, size, t });
      const history = (histories.get(id) ?? []).filter((f) => (t - f.t) / factor <= 3);
      history.push({ t, id, joints, aspect: this.aspect }); histories.set(id, history);
      for (const event of [...bowlingActions(history, factor), ...followThroughActions(history, factor)]) {
        const nearby = events.findIndex((e) => e.id === event.id && Math.abs(e.t - event.t) < 1.8 * factor);
        if (nearby < 0) events.push(event);
        else if (event.confidence > events[nearby].confidence) events[nearby] = event;
      }
    }
    // Bound memory for full sessions. Only short body histories and detected event snapshots survive.
    for (const [id, old] of identities) if ((t - old.t) / factor > 3) { identities.delete(id); histories.delete(id); }
  }
}

/**
 * How many body trackers to run side by side. Each one is a separate copy of the model on its own
 * core, so phones and low-memory devices get at most two, and short videos are not worth splitting.
 */
export function poseWorkers(frames: number, cores: number, touch: boolean, memoryGb = 8): number {
  const most = memoryGb < 4 || cores < 4 ? 1 : touch || cores < 8 ? 2 : cores < 12 ? 3 : 4;
  return Math.max(1, Math.min(most, Math.floor(frames / 60)));
}

/** Contiguous [from, to) shares of `frames` that cover every frame exactly once. */
export function splitFrames(frames: number, parts: number): { from: number; to: number }[] {
  return Array.from({ length: parts }, (_, i) => ({ from: Math.round((i * frames) / parts), to: Math.round(((i + 1) * frames) / parts) }));
}
