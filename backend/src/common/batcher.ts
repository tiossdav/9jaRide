/**
 * Gathers the single-key lookups asked for within a short window into one query. Many held requests each asking "has my ride changed?" then cost
 * one query per window instead of one each.
 */
export class Batcher<V> {
  private waiting = new Map<string, { resolve: (v: V | undefined) => void; reject: (e: unknown) => void }[]>();
  private timer: NodeJS.Timeout | null = null;

  constructor(private readonly load: (keys: string[]) => Promise<Map<string, V>>, private readonly windowMs = 200) {}

  get(key: string): Promise<V | undefined> {
    return new Promise((resolve, reject) => {
      const list = this.waiting.get(key);
      if (list) list.push({ resolve, reject });
      else this.waiting.set(key, [{ resolve, reject }]);
      this.timer ??= setTimeout(() => void this.run(), this.windowMs);
    });
  }

  private async run(): Promise<void> {
    const batch = this.waiting;
    this.waiting = new Map();
    this.timer = null;
    try {
      const found = await this.load([...batch.keys()]);
      for (const [key, list] of batch) for (const w of list) w.resolve(found.get(key));
    } catch (e) {
      for (const list of batch.values()) for (const w of list) w.reject(e);
    }
  }
}
