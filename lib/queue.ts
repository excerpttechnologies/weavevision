import { Queue, type ConnectionOptions } from "bullmq";

export const BULK_QUEUE_NAME = "woven-bulk-catalog";
const QUEUE_JOB_NAME = "catalog";
const REGENERATION_JOB_NAME = "regenerate";
const ENQUEUE_TIMEOUT_MS = 8_000;

export type BulkQueueJobData = {
  kind?: "catalog" | "regenerate";
  jobId: string;
  itemId?: string;
};

export function redisUrl(): string {
  return process.env.REDIS_URL?.trim() ?? "";
}

/** True when REDIS_URL is set. The worker must also be running to process jobs. */
export function isQueueConfigured(): boolean {
  return Boolean(redisUrl());
}

/**
 * Connection options for BullMQ. Workers need maxRetriesPerRequest: null.
 * Producers fail fast when Redis is down so the API can return a clear error.
 */
export function redisConnectionOptions(options: { producer?: boolean } = {}): ConnectionOptions {
  const raw = redisUrl();
  if (!raw) throw new Error("REDIS_URL is not set.");
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    throw new Error("REDIS_URL is not a valid URL. Use redis://host:port.");
  }
  if (url.protocol !== "redis:" && url.protocol !== "rediss:") {
    throw new Error("REDIS_URL must start with redis:// or rediss://.");
  }
  const dbNumber = url.pathname.length > 1 ? Number(url.pathname.slice(1)) : undefined;

  const base = {
    host: url.hostname,
    port: url.port ? Number(url.port) : 6379,
    username: url.username ? decodeURIComponent(url.username) : undefined,
    password: url.password ? decodeURIComponent(url.password) : undefined,
    db: dbNumber !== undefined && Number.isInteger(dbNumber) ? dbNumber : undefined,
    maxRetriesPerRequest: null,
  };

  if (options.producer) {
    return {
      ...base,
      maxRetriesPerRequest: 1,
      enableOfflineQueue: false,
      connectTimeout: 5_000,
    };
  }

  return {
    ...base,
    ...(url.protocol === "rediss:" ? { tls: {} } : {}),
  };
}

const globalForQueue = globalThis as unknown as { __wovenBulkQueue?: Queue };

export function getBulkQueue(): Queue {
  if (!isQueueConfigured()) throw new Error("REDIS_URL is not set.");
  globalForQueue.__wovenBulkQueue ??= new Queue(BULK_QUEUE_NAME, {
    connection: redisConnectionOptions({ producer: true }),
    defaultJobOptions: {
      // One attempt only: a retry after an ambiguous failure could charge twice.
      attempts: 1,
      removeOnComplete: { age: 7 * 24 * 3600, count: 200 },
      removeOnFail: { age: 7 * 24 * 3600, count: 200 },
    },
  });
  return globalForQueue.__wovenBulkQueue;
}

async function withQueueTimeout<T>(operation: Promise<T>, message: string): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    return await Promise.race([
      operation,
      new Promise<never>((_, reject) => {
        timer = setTimeout(() => reject(new Error(message)), ENQUEUE_TIMEOUT_MS);
      }),
    ]);
  } finally {
    if (timer) clearTimeout(timer);
  }
}

/**
 * Adds the catalog queue job for a bulk job. With `force`, any retained
 * completed/failed queue job with the same id is removed first so RESUME can
 * schedule the paused batch again. An active queue job is never duplicated:
 * BullMQ keeps the running job and the worker observes the control flags.
 */
export async function enqueueBulkJob(
  jobId: string,
  options: { force?: boolean } = {},
): Promise<void> {
  const queue = getBulkQueue();
  if (options.force) {
    try {
      await withQueueTimeout(queue.remove(jobId), "The queue did not answer in time.");
    } catch {
      // A locked (active) job cannot be removed; the running worker handles it.
    }
  }
  await withQueueTimeout(
    queue.add(
      QUEUE_JOB_NAME,
      { kind: "catalog", jobId } satisfies BulkQueueJobData,
      {
        jobId,
        removeOnComplete: { age: 7 * 24 * 3600, count: 200 },
        removeOnFail: { age: 7 * 24 * 3600, count: 200 },
      },
    ),
    "The queue did not answer in time.",
  );
}

/**
 * Schedules one product regeneration. Regeneration runs while the batch is
 * paused or already finished, without disturbing the queue of pending items.
 */
export async function enqueueRegenerationJob(
  jobId: string,
  itemId: string,
  options: { attempt?: number; delayMs?: number } = {},
): Promise<void> {
  const queue = getBulkQueue();
  const queueJobId = `regen-${jobId}-${itemId}`.slice(0, 120);
  try {
    await withQueueTimeout(queue.remove(queueJobId), "The queue did not answer in time.");
  } catch {
    // Active regeneration jobs cannot be removed; the new request is handled inline.
  }
  await withQueueTimeout(
    queue.add(
      REGENERATION_JOB_NAME,
      { kind: "regenerate", jobId, itemId } satisfies BulkQueueJobData,
      {
        jobId: queueJobId,
        delay: options.delayMs,
        attempts: 1,
        removeOnComplete: { age: 7 * 24 * 3600, count: 500 },
        removeOnFail: { age: 7 * 24 * 3600, count: 500 },
      },
    ),
    "The queue did not answer in time.",
  );
}

/** Removes a waiting queue job (used when a batch is cancelled before it runs). */
export async function cancelQueuedBulkJob(jobId: string): Promise<boolean> {
  try {
    const queue = getBulkQueue();
    await withQueueTimeout(queue.remove(jobId), "The queue did not answer in time.");
    return true;
  } catch {
    return false;
  }
}
