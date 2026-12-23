import { Queue, type ConnectionOptions } from "bullmq";

export const BULK_QUEUE_NAME = "woven-bulk-catalog";
const QUEUE_JOB_NAME = "catalog";
const ENQUEUE_TIMEOUT_MS = 8_000;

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

export async function enqueueBulkJob(jobId: string): Promise<void> {
  const queue = getBulkQueue();
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    await Promise.race([
      queue.add(QUEUE_JOB_NAME, { jobId }, { jobId }),
      new Promise<never>((_, reject) => {
        timer = setTimeout(() => reject(new Error("The queue did not answer in time.")), ENQUEUE_TIMEOUT_MS);
      }),
    ]);
  } finally {
    if (timer) clearTimeout(timer);
  }
}
