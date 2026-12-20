/** Token bucket: smooths bursts per platform so we stay under each API's rate limits. */
export class TokenBucket {
  private tokens: number;
  private last: number;
  constructor(
    private capacity: number,
    private refillPerSec: number,
    private now: () => number = Date.now,
  ) {
    this.tokens = capacity;
    this.last = now();
  }
  private refill() {
    const t = this.now();
    this.tokens = Math.min(this.capacity, this.tokens + ((t - this.last) / 1000) * this.refillPerSec);
    this.last = t;
  }
  /** Milliseconds to wait before a token is available (0 = take now). */
  tryTake(): number {
    this.refill();
    if (this.tokens >= 1) {
      this.tokens -= 1;
      return 0;
    }
    return Math.ceil(((1 - this.tokens) / this.refillPerSec) * 1000);
  }
  async take(): Promise<void> {
    for (;;) {
      const wait = this.tryTake();
      if (wait === 0) return;
      await new Promise((r) => setTimeout(r, wait));
    }
  }
}

/** Per-platform pacing, conservative versus each platform's published limits. */
export const PLATFORM_RATES: Record<string, { capacity: number; perSec: number }> = {
  x: { capacity: 5, perSec: 0.5 },
  linkedin: { capacity: 5, perSec: 1 },
  bluesky: { capacity: 10, perSec: 2 },
  mastodon: { capacity: 10, perSec: 2 },
  telegram: { capacity: 20, perSec: 0.33 }, // ~20 posts/minute per channel
  discord: { capacity: 5, perSec: 1 },
};
