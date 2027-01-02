/**
 * Next.js instrumentation entry point. Starts the background bulk recovery
 * sweep so jobs interrupted by a restart — and products that failed on an older
 * worker build — are processed inside the app process when the separate queue
 * worker is stale or down.
 */
export async function register() {
  if (process.env.NEXT_RUNTIME !== "nodejs") return;
  if (process.env.NEXT_PHASE === "phase-production-build") return;
  try {
    const { startBulkRecoverySweep } = await import("./lib/bulk-dispatch");
    startBulkRecoverySweep();
  } catch (error) {
    console.error(
      "[woven-app] bulk recovery sweep could not start:",
      error instanceof Error ? error.message : error,
    );
  }
}
