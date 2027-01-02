// Shadow v5.0 — Strict FIFO Serial Transcription Queue
// Prevents out-of-order captions, concurrent API races, and 429 burst storms.

export class SerialAudioQueue {
  constructor({ maxPending = 5, onError = () => {} } = {}) {
    this.maxPending = maxPending;
    this.onError = onError;
    this.queue = [];
    this.running = false;
    this.backoffUntil = 0;
  }

  enqueue(taskFn) {
    // Drop oldest stale chunk if backlog grows too large so captions stay live
    if (this.queue.length >= this.maxPending) {
      this.queue.shift();
    }
    this.queue.push(taskFn);
    if (!this.running) this.drain();
  }

  clear() {
    this.queue = [];
  }

  async drain() {
    this.running = true;
    while (this.queue.length > 0) {
      const now = Date.now();
      if (this.backoffUntil > now) {
        await new Promise((r) => setTimeout(r, this.backoffUntil - now));
      }
      const job = this.queue.shift();
      if (!job) continue;
      try {
        await job();
      } catch (err) {
        const msg = String(err?.message || err || '');
        if (msg.includes('429') || msg.toLowerCase().includes('rate limit')) {
          this.backoffUntil = Date.now() + 8000;
        }
        this.onError(msg);
      }
    }
    this.running = false;
  }
}
