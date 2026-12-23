import { Worker, type Job } from "bullmq";
import { bulkItemInput } from "./bulk";
import { executeGeneration } from "./generation-core";
import { redactError } from "./openai";
import { BULK_QUEUE_NAME, isQueueConfigured, redisConnectionOptions } from "./queue";
import { getBulkJobById, saveBulkJob } from "./store";
import type { BulkJobRecord, TokenUsage } from "./types";

const FATAL_CODES = new Set(["daily_limit", "monthly_limit", "missing_api_key"]);

function log(message: string): void {
  console.log(`[woven-worker] ${new Date().toISOString()} ${message}`);
}

function logError(message: string, error: unknown): void {
  const text = error instanceof Error ? error.message : String(error);
  console.error(`[woven-worker] ${new Date().toISOString()} ${message}: ${redactError(text)}`);
}

function addUsage(total: TokenUsage, next: TokenUsage): TokenUsage {
  return {
    inputTokens: (total.inputTokens ?? 0) + (next.inputTokens ?? 0),
    textInputTokens: (total.textInputTokens ?? 0) + (next.textInputTokens ?? 0),
    imageInputTokens: (total.imageInputTokens ?? 0) + (next.imageInputTokens ?? 0),
    outputTokens: (total.outputTokens ?? 0) + (next.outputTokens ?? 0),
    imageOutputTokens: (total.imageOutputTokens ?? 0) + (next.imageOutputTokens ?? 0),
    totalTokens: (total.totalTokens ?? 0) + (next.totalTokens ?? 0),
  };
}

/**
 * Process all queued products of one bulk job, one at a time. Each product
 * uses the same generation pipeline as the single-image route. A failing
 * product is recorded and does not stop the rest of the job, unless the
 * failure is a spending limit or a missing API key.
 */
export async function processBulkJob(jobId: string): Promise<void> {
  const job = await getBulkJobById(jobId);
  if (!job) {
    log(`bulk job ${jobId} was not found; skipping`);
    return;
  }
  if (job.status !== "queued" && job.status !== "processing") {
    log(`bulk job ${jobId} is already ${job.status}; skipping`);
    return;
  }

  job.status = "processing";
  job.startedAt ??= new Date().toISOString();
  job.updatedAt = new Date().toISOString();
  job.error = undefined;
  await saveBulkJob(job);
  log(`bulk job ${jobId} started (${job.totalItems} products)`);

  let fatalCode: string | null = null;
  let fatalMessage = "";
  let usage: TokenUsage = job.usage ?? {};

  for (const item of job.items) {
    if (item.status !== "queued") continue;

    if (fatalCode) {
      item.status = "failed";
      item.error = fatalMessage;
      job.failedItems += 1;
      job.updatedAt = new Date().toISOString();
      await saveBulkJob(job);
      continue;
    }

    item.status = "processing";
    item.error = undefined;
    job.updatedAt = new Date().toISOString();
    await saveBulkJob(job);

    let result: Awaited<ReturnType<typeof executeGeneration>>;
    try {
      result = await executeGeneration(job.userId, bulkItemInput(job, item));
    } catch (error) {
      logError(`bulk job ${jobId} item ${item.index + 1} crashed`, error);
      result = {
        ok: false,
        status: 500,
        error: "The worker hit an unexpected error on this product.",
      };
    }

    if (result.ok) {
      item.status = "completed";
      item.generationId = result.generation.id;
      job.completedItems += 1;
      usage = addUsage(usage, result.generation.usage);
      job.usage = usage;
      job.costUsd += result.generation.costUsd;
      job.costInr = job.costUsd * job.usdToInr;
      log(`bulk job ${jobId} item ${item.index + 1}/${job.totalItems} completed`);
    } else {
      item.status = "failed";
      item.error = result.error;
      job.failedItems += 1;
      logError(`bulk job ${jobId} item ${item.index + 1}/${job.totalItems} failed`, new Error(result.error));
      if (result.code && FATAL_CODES.has(result.code)) {
        fatalCode = result.code;
        fatalMessage = `Skipped: ${result.error}`;
      }
    }

    job.updatedAt = new Date().toISOString();
    await saveBulkJob(job);
  }

  job.status =
    job.failedItems === 0 ? "completed" : job.completedItems > 0 ? "completed_with_errors" : "failed";
  job.finishedAt = new Date().toISOString();
  job.updatedAt = job.finishedAt;
  await saveBulkJob(job);
  log(`bulk job ${jobId} finished: ${job.status} (${job.completedItems} ready, ${job.failedItems} failed)`);
}

/** If BullMQ gives up on a job, make sure the stored record is not left "processing". */
async function reconcileFailedJob(jobId: string, error: unknown): Promise<void> {
  try {
    const job = await getBulkJobById(jobId);
    if (!job || (job.status !== "queued" && job.status !== "processing")) return;
    const message = redactError(error instanceof Error ? error.message : String(error));
    const reason = `The worker stopped before this product finished: ${message}`;
    for (const item of job.items) {
      if (item.status === "processing") {
        item.status = "failed";
        item.error = reason;
        job.failedItems += 1;
      } else if (item.status === "queued") {
        item.status = "failed";
        item.error = "Skipped: the worker stopped this job.";
        job.failedItems += 1;
      }
    }
    job.status = job.completedItems > 0 ? "completed_with_errors" : "failed";
    job.error = "The worker stopped before the job finished. Start the worker again and create a new job for the remaining products.";
    job.finishedAt = new Date().toISOString();
    job.updatedAt = job.finishedAt;
    await saveBulkJob(job);
  } catch (caught) {
    logError(`could not update failed bulk job ${jobId}`, caught);
  }
}

export function startBulkWorker(): Worker {
  if (!isQueueConfigured()) throw new Error("REDIS_URL is not set.");

  const worker = new Worker(
    BULK_QUEUE_NAME,
    async (job: Job) => {
      const jobId = String(job.data?.jobId ?? job.id ?? "");
      if (!jobId) throw new Error("Queue job has no bulk job id.");
      await processBulkJob(jobId);
    },
    {
      connection: redisConnectionOptions(),
      concurrency: 1,
    },
  );

  worker.on("ready", () => log("connected to Redis; waiting for bulk jobs"));
  worker.on("active", (job) => log(`picked up ${job.id}`));
  worker.on("failed", (job, error) => {
    logError(`queue job ${job?.id ?? "unknown"} failed`, error);
    const jobId = String(job?.data?.jobId ?? job?.id ?? "");
    if (jobId) void reconcileFailedJob(jobId, error);
  });
  worker.on("error", (error) => logError("worker error", error));

  return worker;
}

export type { BulkJobRecord };
