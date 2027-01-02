import Redis from "ioredis";

/**
 * Worker protocol version understood by this build of the web app.
 *
 * Bump it whenever the worker's processing behaviour changes in a way the app
 * depends on (for example the ERP offline fallback). The app only hands bulk
 * work to a worker whose heartbeat reports the same version: a worker process
 * left running an older build after a deploy — or a worker that is down — is
 * bypassed and the job runs inside the app process instead.
 */
export const WORKER_PROTOCOL_VERSION = 2;

const HEARTBEAT_KEY = "woven:bulk-worker:heartbeat";
const HEARTBEAT_TTL_SECONDS = 30;
const HEARTBEAT_INTERVAL_MS = 10_000;
const MAX_HEARTBEAT_AGE_MS = 45_000;

export type WorkerHealth = "current" | "stale" | "unknown";

type WorkerHeartbeat = {
  version: number;
  at: number;
  pid: number;
};

function redisUrl(): string {
  return process.env.REDIS_URL?.trim() ?? "";
}

/**
 * Reads the heartbeat published by startWorkerHeartbeat() in the worker
 * process. "unknown" means Redis itself could not be queried, so callers keep
 * the normal queue error handling.
 */
export async function readWorkerHealth(): Promise<WorkerHealth> {
  const url = redisUrl();
  if (!url) return "unknown";
  const client = new Redis(url, {
    lazyConnect: true,
    maxRetriesPerRequest: 1,
    enableOfflineQueue: false,
    connectTimeout: 2_000,
    retryStrategy: () => null,
  });
  client.on("error", () => undefined);
  try {
    await client.connect();
    const raw = await client.get(HEARTBEAT_KEY);
    if (!raw) return "stale";
    const beat = JSON.parse(raw) as Partial<WorkerHeartbeat>;
    if (beat.version !== WORKER_PROTOCOL_VERSION) return "stale";
    if (typeof beat.at !== "number" || Date.now() - beat.at > MAX_HEARTBEAT_AGE_MS) {
      return "stale";
    }
    return "current";
  } catch {
    return "unknown";
  } finally {
    client.disconnect();
  }
}

/**
 * Publishes the heartbeat of the real BullMQ worker process. The key expires
 * on its own if the worker dies, so the app falls back to inline processing
 * until a worker on the current build is running again.
 */
export function startWorkerHeartbeat(): () => void {
  const url = redisUrl();
  if (!url) return () => undefined;
  const client = new Redis(url, {
    maxRetriesPerRequest: 1,
    enableOfflineQueue: false,
  });
  client.on("error", () => undefined);
  const beat = () => {
    const payload: WorkerHeartbeat = {
      version: WORKER_PROTOCOL_VERSION,
      at: Date.now(),
      pid: process.pid,
    };
    void client
      .set(HEARTBEAT_KEY, JSON.stringify(payload), "EX", HEARTBEAT_TTL_SECONDS)
      .catch(() => undefined);
  };
  beat();
  const timer = setInterval(beat, HEARTBEAT_INTERVAL_MS);
  timer.unref?.();
  return () => clearInterval(timer);
}
