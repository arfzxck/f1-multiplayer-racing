/**
 * Lap counting for one car.
 *
 * The lap is divided into timing sectors. A car only gets credit for a sector when it
 * enters the one it is expected to enter next, so:
 *   - reversing over the line and crossing it again does not count,
 *   - cutting across the infield does not count (the skipped sectors are never credited),
 *   - a lap needs every sector in order.
 * `skip` is the number of sectors that may be missed in one update. The local car uses 1;
 * cars tracked from network updates use 2 to tolerate lost packets.
 */
export class LapTracker {
  constructor(track, skip = 1) {
    this.track = track;
    this.skip = skip;
    this.reset(0);
  }

  reset(s0) {
    const K = this.track.sectors;
    this.startSector = this.track.sectorOf(s0);
    this.expected = (this.startSector + 1) % K;
    this.current = this.startSector;
    this.sectorsDone = 0; // sectors entered legitimately since the start
    this.crossings = 0; // validated crossings of the start/finish line
    this.crossTimes = [];
    this.lastS = s0;
    this.lastT = 0;
    // Distance raced, relative to the first crossing of the line (negative on the grid).
    this.progress = s0 - this.track.length;
    this._base = this.progress - (s0 - this.startSector * this.track.sectorLength);
  }

  /** Re-anchor after a rejected position so later timing interpolation stays sane. */
  resync(s, t) {
    this.lastS = s;
    this.lastT = t;
  }

  /**
   * Feed a new position. Returns the interpolated time of the line crossing when this
   * update completed a valid crossing, otherwise null.
   */
  update(s, t) {
    const tr = this.track;
    const K = tr.sectors;
    const L = tr.length;
    const c = tr.sectorOf(s);
    let crossed = false;
    const steps = (c - this.expected + K) % K;
    // The sector must also be entered from behind: arriving at it backwards does not count.
    const from = (c - tr.sectorOf(this.lastS) + K) % K;
    if (c !== this.current && steps <= this.skip && from >= 1 && from <= this.skip + 1) {
      for (let i = 0; i <= steps; i++) {
        if ((this.expected + i) % K === 0) crossed = true;
      }
      this.sectorsDone += steps + 1;
      this.expected = (c + 1) % K;
      this.current = c;
      this._base += (steps + 1) * tr.sectorLength;
    }
    let crossTime = null;
    if (crossed) {
      const before = this.lastS > L / 2 ? L - this.lastS : 0;
      const after = s < L / 2 ? s : 0;
      const frac = before + after > 0 ? before / (before + after) : 1;
      crossTime = this.lastT + (t - this.lastT) * frac;
      this.crossings++;
      this.crossTimes.push(crossTime);
    }
    // Progress only grows while the car is inside the last credited sector.
    if (c === this.current) {
      const p = this._base + (s - c * tr.sectorLength);
      if (p > this.progress) this.progress = p;
    }
    this.lastS = s;
    this.lastT = t;
    return crossTime;
  }

  /** Laps fully completed (0 until the second crossing of the line). */
  get lapsCompleted() {
    return Math.max(0, this.crossings - 1);
  }

  bestLap() {
    let best = null;
    for (let i = 1; i < this.crossTimes.length; i++) {
      const d = this.crossTimes[i] - this.crossTimes[i - 1];
      if (best === null || d < best) best = d;
    }
    return best;
  }
}
