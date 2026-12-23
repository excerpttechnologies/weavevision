type Bucket = { count: number; resetAt: number };

const globalForLimits = globalThis as unknown as {
  __wovenLimits?: Map<string, Bucket>;
  __wovenInFlight?: Set<string>;
  __wovenLocks?: Map<string, Promise<unknown>>;
};

const buckets = (globalForLimits.__wovenLimits ??= new Map());
const inFlight = (globalForLimits.__wovenInFlight ??= new Set());
const locks = (globalForLimits.__wovenLocks ??= new Map());

export type LimitResult = { ok: true } | { ok: false; retryAfterSeconds: number };

export function rateLimit(key: string, limit: number, windowMs: number): LimitResult {
  const now = Date.now();
  const bucket = buckets.get(key);
  if (!bucket || bucket.resetAt <= now) {
    buckets.set(key, { count: 1, resetAt: now + windowMs });
    return { ok: true };
  }
  if (bucket.count >= limit) {
    return { ok: false, retryAfterSeconds: Math.ceil((bucket.resetAt - now) / 1000) };
  }
  bucket.count += 1;
  return { ok: true };
}

export function acquireGenerationLock(key: string): boolean {
  if (inFlight.has(key)) return false;
  inFlight.add(key);
  return true;
}

export function releaseGenerationLock(key: string): void {
  inFlight.delete(key);
}

/** Serialize generation work for one user to avoid parallel duplicate charges. */
export async function withGenerationLock<T>(key: string, task: () => Promise<T>): Promise<T> {
  const previous = locks.get(key) ?? Promise.resolve();
  let release: () => void = () => undefined;
  const current = new Promise<void>((resolve) => {
    release = resolve;
  });
  locks.set(key, previous.then(() => current));
  await previous;
  try {
    return await task();
  } finally {
    release();
    if (locks.get(key) === current) locks.delete(key);
  }
}
