import { loadEnvConfig } from "@next/env";

async function main(): Promise<void> {
  // The worker is a separate process, so it loads the same env files as the
  // Next.js app (.env, then .env.local overrides) before importing app code.
  loadEnvConfig(process.cwd());

  const { isQueueConfigured } = await import("../lib/queue");
  if (!isQueueConfigured()) {
    console.error(
      "[woven-worker] REDIS_URL is not set. Add REDIS_URL=redis://localhost:6379 to .env and start the worker again.",
    );
    process.exit(1);
  }

  const { startBulkWorker } = await import("../lib/bulk-processor");
  const worker = startBulkWorker();

  const shutdown = async (signal: string) => {
    console.log(`[woven-worker] ${signal} received. Closing after the current product...`);
    try {
      await worker.close();
    } finally {
      process.exit(0);
    }
  };
  process.on("SIGINT", () => void shutdown("SIGINT"));
  process.on("SIGTERM", () => void shutdown("SIGTERM"));
}

main().catch((error) => {
  console.error("[woven-worker] The worker could not start:", error);
  process.exit(1);
});
