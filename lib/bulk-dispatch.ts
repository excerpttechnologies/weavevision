import { WORKER_INSTANCE_ID } from "./bulk-control";
import { activeVersion, resetInterruptedItems } from "./catalog-review";
import {
  enqueueBulkJob,
  enqueueRegenerationJob,
  isQueueConfigured,
} from "./queue";
import { listAllBulkJobs, saveBulkJob } from "./store";
import type { BulkJobRecord } from "./types";
import { readWorkerHealth, type WorkerHealth } from "./worker-health";

/**
 * Bulk job dispatch with an automatic in-app fallback.
 *
 * Normally the separate BullMQ worker process (npm run worker) processes bulk
 * jobs. That process is not restarted by a web deploy, so after a release it
 * can keep running an older build — or be down entirely. Before handing work to
 * the queue we read the worker's heartbeat: when the worker is stale, the job
 * runs inside the web app process instead (same processor, same leases, same
 * persisted records). The app never publishes a heartbeat itself, so the real
 * worker takes over again as soon as it is restarted on the current build.
 */

const RUNNING_STATUSES = new Set([
  "queued",
  "processing",
  "resuming",
  "pause_requested",
  "cancelling",
]);

/** Tail of the failure message written by builds without the offline ERP fallback. */
const LEGACY_ERP_ERROR = "ERP-dependent processing is paused; no images were generated.";

const SWEEP_INTERVAL_MS = 2 * 60_000;

export type BulkDispatchMode = "queue" | "inline";

type DispatchGlobals = {
  __wovenInlineKeys?: Set<string>;
  __wovenInlineChain?: Promise<void>;
  __wovenSweepStarted?: boolean;
  __wovenSweepRunning?: boolean;
};

const globalForDispatch = globalThis as unknown as DispatchGlobals;

function inlineKeys(): Set<string> {
  globalForDispatch.__wovenInlineKeys ??= new Set();
  return globalForDispatch.__wovenInlineKeys;
}

function log(message: string): void {
  console.log(`[woven-app] ${message}`);
}

function logError(message: string, error: unknown): void {
  console.error(
    `[woven-app] ${message}: ${error instanceof Error ? error.message : String(error)}`,
  );
}

/**
 * Serializes inline work inside the app process (one job at a time, matching
 * the worker's default concurrency of 1) so paid generation calls never overlap.
 */
function scheduleInline(task: () => Promise<void>): void {
  const previous = globalForDispatch.__wovenInlineChain ?? Promise.resolve();
  globalForDispatch.__wovenInlineChain = previous
    .catch(() => undefined)
    .then(task)
    .catch(() => undefined);
}

function runInline(key: string, label: string, task: () => Promise<void>): void {
  const keys = inlineKeys();
  if (keys.has(key)) return;
  keys.add(key);
  scheduleInline(async () => {
    try {
      log(label);
      await task();
    } catch (error) {
      logError(`${label} failed`, error);
    } finally {
      keys.delete(key);
    }
  });
}

function runInlineBulkJob(jobId: string): void {
  runInline(
    `job:${jobId}`,
    `processing bulk job ${jobId} inside the app (queue worker stale or down)`,
    async () => {
      const { processBulkJob } = await import("./bulk-processor");
      await processBulkJob(jobId);
    },
  );
}

function runInlineRegeneration(jobId: string, itemId: string): void {
  runInline(
    `regen:${jobId}:${itemId}`,
    `regenerating ${jobId}/${itemId} inside the app (queue worker stale or down)`,
    async () => {
      const { processRegenerationJob } = await import("./bulk-processor");
      await processRegenerationJob(jobId, itemId);
    },
  );
}

/**
 * Schedules a bulk job: queued to the BullMQ worker when a current worker is
 * heartbeating, or run inline when the worker is stale/absent. When REDIS_URL
 * is not set this behaves exactly like enqueueBulkJob (throws the same error).
 */
export async function dispatchBulkJob(
  jobId: string,
  options: { force?: boolean } = {},
): Promise<BulkDispatchMode> {
  if (!isQueueConfigured()) {
    await enqueueBulkJob(jobId, options);
    return "queue";
  }
  const health = await readWorkerHealth();
  if (health === "stale") {
    runInlineBulkJob(jobId);
    return "inline";
  }
  await enqueueBulkJob(jobId, options);
  return "queue";
}

/** Schedules one product regeneration, inline when the worker is stale/absent. */
export async function dispatchRegenerationJob(
  jobId: string,
  itemId: string,
  options: { attempt?: number; delayMs?: number } = {},
): Promise<BulkDispatchMode> {
  if (!isQueueConfigured()) {
    await enqueueRegenerationJob(jobId, itemId, options);
    return "queue";
  }
  const health = await readWorkerHealth();
  if (health === "stale") {
    runInlineRegeneration(jobId, itemId);
    return "inline";
  }
  await enqueueRegenerationJob(jobId, itemId, options);
  return "queue";
}

async function dispatchRecovered(jobId: string, health: WorkerHealth): Promise<void> {
  if (health === "stale") {
    runInlineBulkJob(jobId);
    return;
  }
  try {
    await enqueueBulkJob(jobId, { force: true });
  } catch (error) {
    logError(`could not re-queue recovered job ${jobId}`, error);
  }
}

/**
 * Re-queues products that failed with the old "ERP unavailable" error written
 * by builds without the offline Print Description fallback. Clearing the error
 * and bumping retryCount makes it a fresh, single attempt; each item can only
 * be picked up once because the legacy message no longer exists in new errors.
 */
async function retryLegacyErpFailures(
  jobs: BulkJobRecord[],
  health: WorkerHealth,
): Promise<number> {
  let retried = 0;
  const nowIso = new Date().toISOString();
  for (const job of jobs) {
    if (job.status === "cancelled" || job.status === "cancelling") continue;
    if (RUNNING_STATUSES.has(job.status)) continue;
    if (inlineKeys().has(`job:${job.id}`)) continue;
    const legacyItems = job.items.filter(
      (item) =>
        item.status === "failed" &&
        typeof item.error === "string" &&
        item.error.includes(LEGACY_ERP_ERROR) &&
        item.reviewStatus !== "approved",
    );
    if (legacyItems.length === 0) continue;
    for (const item of legacyItems) {
      item.status = "queued";
      item.error = undefined;
      item.stage = undefined;
      item.reviewRequired = false;
      item.reviewReason = undefined;
      item.retryCount = (item.retryCount ?? 0) + 1;
      item.lastRegenerationError = undefined;
      item.regenerateRequested = false;
      item.regenerateReason = undefined;
      item.regenerateRequestedAt = undefined;
    }
    job.control = {};
    job.status = "queued";
    job.error = undefined;
    job.finishedAt = undefined;
    job.lease = undefined;
    job.updatedAt = nowIso;
    await saveBulkJob(job);
    await dispatchRecovered(job.id, health);
    retried += legacyItems.length;
    log(`retrying ${legacyItems.length} product(s) of job ${job.id} that failed before the offline ERP fallback`);
  }
  return retried;
}

/**
 * Recovers interrupted batches and pending regeneration requests inside the
 * app process when the dedicated worker is stale (old build or down). While a
 * current worker is heartbeating, the worker's own crash recovery owns this
 * and only legacy ERP failures are retried.
 */
export async function recoverInterruptedBulkWork(): Promise<{
  recovered: string[];
  regenerations: number;
  retried: number;
}> {
  const result = { recovered: [] as string[], regenerations: 0, retried: 0 };
  if (!isQueueConfigured()) return result;
  const health = await readWorkerHealth();
  if (health === "unknown") return result;
  const jobs = await listAllBulkJobs();
  result.retried = await retryLegacyErpFailures(jobs, health);
  if (health !== "stale") return result;

  const keys = inlineKeys();
  const now = Date.now();
  for (const job of jobs) {
    const jobKey = `job:${job.id}`;
    if (RUNNING_STATUSES.has(job.status)) {
      if (keys.has(jobKey)) continue;
      const lease = job.lease;
      const ownedElsewhere =
        lease &&
        lease.owner !== WORKER_INSTANCE_ID &&
        Number.isFinite(Date.parse(lease.expiresAt)) &&
        Date.parse(lease.expiresAt) > now;
      if (ownedElsewhere) continue;
      resetInterruptedItems(job);
      job.lease = undefined;
      job.updatedAt = new Date(now).toISOString();
      await saveBulkJob(job);
      runInlineBulkJob(job.id);
      result.recovered.push(job.id);
      log(`recovered interrupted bulk job ${job.id} (${job.status})`);
      continue;
    }
    if (job.status === "cancelled" || job.status === "cancelling") continue;
    for (const item of job.items) {
      if (!item.regenerateRequested) continue;
      if (item.status !== "completed" && item.status !== "failed") continue;
      if (item.reviewStatus === "approved") continue;
      // A product without a generated image needs a fresh retry, not a
      // regeneration: regenerateItem exits immediately without an image.
      if (!activeVersion(item) && !item.generatedImageUrl) continue;
      if (keys.has(`regen:${job.id}:${item.id}`)) continue;
      runInlineRegeneration(job.id, item.id);
      result.regenerations += 1;
    }
  }
  return result;
}

/**
 * Starts the background recovery sweep from instrumentation.ts. Runs once
 * immediately and then every two minutes; the interval never keeps the
 * process alive on its own.
 */
export function startBulkRecoverySweep(): void {
  if (globalForDispatch.__wovenSweepStarted) return;
  globalForDispatch.__wovenSweepStarted = true;
  const sweep = () => {
    if (globalForDispatch.__wovenSweepRunning) return;
    globalForDispatch.__wovenSweepRunning = true;
    void recoverInterruptedBulkWork()
      .then((result) => {
        if (result.recovered.length > 0 || result.regenerations > 0 || result.retried > 0) {
          log(
            `recovery sweep: ${result.recovered.length} batch(es), ${result.regenerations} regeneration(s), ${result.retried} legacy ERP retry(ies)`,
          );
        }
      })
      .catch((error) => logError("bulk recovery sweep failed", error))
      .finally(() => {
        globalForDispatch.__wovenSweepRunning = false;
      });
  };
  sweep();
  const timer = setInterval(sweep, SWEEP_INTERVAL_MS);
  timer.unref?.();
  log("bulk recovery sweep started");
}
