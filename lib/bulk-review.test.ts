import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import type { BulkProcessorDeps } from "./bulk-processor";
import type { ExecuteGenerationResult, GenerateInput } from "./generation-core";
import type {
  BulkItem,
  BulkJobRecord,
  BulkStopMode,
  GenerationRecord,
  GenerationSettings,
} from "./types";

/**
 * End-to-end tests for bulk catalog STOP / REVIEW / REGENERATE controls
 * (spec §12 tests 1-7 plus fidelity and naming rules).
 *
 * The local JSON database and uploads directory resolve their paths from
 * process.cwd() when the modules are first imported, so the suite switches to
 * an isolated temp directory before importing the app modules.
 */

let passed = 0;

async function test(name: string, fn: () => void | Promise<void>): Promise<void> {
  try {
    await fn();
    passed += 1;
  } catch (error) {
    console.error(`FAILED: ${name}`);
    throw error;
  }
}

const NOW = "2026-01-01T00:00:00.000Z";

async function runSuite(): Promise<void> {
  const review = await import("./catalog-review");
  const fidelity = await import("./catalog-fidelity");
  const processor = await import("./bulk-processor");
  const store = await import("./store");
  const control = await import("./bulk-control");

  const {
    STOPPED_CONFIRMATION_MESSAGE,
    REJECTION_REASONS,
    activeVersion,
    approveItemVersion,
    approvedImageFileName,
    approvedImageUrls,
    isItemUploaded,
    isValidVersionForApproval,
    jobCounters,
    recordGeneratedVersion,
    rejectItem,
    requestItemRegeneration,
    uploadableApprovedItems,
  } = review;
  const { evaluateCategoryFidelity } = fidelity;
  const { processBulkJob, processRegenerationJob, recoverInterruptedJobs } = processor;
  const { getBulkJobById, saveBulkJob } = store;
  const { acquireJobLease, uploadApprovedItem, uploadApprovedItems } = control;

  function baseSettings(): GenerationSettings {
    return {
      generationMode: "reference",
      provider: "openai",
      category: "saree",
      templateId: "saree-black-mannequin",
      templateName: "Saree black mannequin",
      subjectId: "black-mannequin",
      subjectName: "Black mannequin",
      backgroundId: "studio-white",
      backgroundName: "Studio white",
      poseId: "front",
      poseName: "Front",
      lighting: "soft",
      quality: "medium",
      qualityLabel: "Standard",
      aspectRatio: "portrait",
      size: "1024x1536",
      count: 1,
    };
  }

  function makeItem(jobId: string, index: number): BulkItem {
    return {
      id: `${jobId}-item-${index + 1}`,
      index,
      label: `Product ${index + 1}`,
      productImages: [`local://original-${index + 1}.jpg`],
      fabricImages: [],
      status: "queued",
      createdAt: NOW,
      barcode: `4A${1701 + index}`,
    };
  }

  function makeJob(id: string, count: number): BulkJobRecord {
    const settings = baseSettings();
    const items = Array.from({ length: count }, (_, index) => makeItem(id, index));
    return {
      id,
      kind: "bulk-job",
      userId: "test-user",
      requestId: `req-${id}`,
      name: `Batch ${id}`,
      status: "queued",
      templateId: settings.templateId,
      templateName: settings.templateName ?? "Template",
      settings,
      input: {
        provider: "openai",
        templateId: settings.templateId,
        category: "saree",
        subjectId: "black-mannequin",
        backgroundId: "studio-white",
        poseId: "front",
        lighting: "soft",
        quality: "medium",
        aspectRatio: "portrait",
        count: 1,
        customInstructions: "",
        attributes: {},
        outfitType: "",
        styleReferenceUrl: "",
      },
      model: "gpt-image-2.6-sunburst",
      items,
      totalItems: count,
      completedItems: 0,
      failedItems: 0,
      usage: {},
      estimatedCostUsd: 0,
      costUsd: 0,
      costInr: 0,
      usdToInr: 88,
      uploadMode: "manual",
      control: {},
      createdAt: NOW,
      updatedAt: NOW,
    };
  }

  let generationSequence = 0;
  function makeGeneration(
    userId: string,
    input: GenerateInput,
    imageUrl: string,
  ): GenerationRecord {
    generationSequence += 1;
    return {
      id: `gen-${generationSequence}`,
      kind: "generation",
      userId,
      requestId: input.requestId,
      status: "completed",
      provider: "openai",
      originalImageUrl: input.productImages[0],
      productImages: input.productImages,
      fabricImages: input.fabricImages,
      generatedImageUrls: [imageUrl],
      templateId: input.templateId,
      prompt: "prompt",
      attributes: input.attributes ?? {},
      settings: baseSettings(),
      model: "gpt-image-2.6-sunburst",
      usage: { totalTokens: 10 },
      estimatedCostUsd: 0.01,
      costUsd: 0.01,
      costInr: 0.88,
      usdToInr: 88,
      durationMs: 5,
      saved: false,
      reviewed: false,
      createdAt: new Date().toISOString(),
    };
  }

  type Stub = {
    calls: GenerateInput[];
    executeGeneration: NonNullable<BulkProcessorDeps["executeGeneration"]>;
  };

  function makeStub(
    options: {
      onCall?: (input: GenerateInput, callNumber: number) => Promise<void> | void;
      imagePrefix?: string;
    } = {},
  ): Stub {
    const calls: GenerateInput[] = [];
    const executeGeneration: NonNullable<BulkProcessorDeps["executeGeneration"]> = async (
      userId,
      input,
    ) => {
      calls.push(input);
      if (options.onCall) await options.onCall(input, calls.length);
      const result: ExecuteGenerationResult = {
        ok: true,
        generation: makeGeneration(
          userId,
          input,
          `local://${options.imagePrefix ?? "generated"}-${calls.length}.jpg`,
        ),
      };
      return result;
    };
    return { calls, executeGeneration };
  }

  /** Mirrors the backend STOP endpoint: persisted control flag + status. */
  async function requestStop(jobId: string, mode: BulkStopMode): Promise<void> {
    const stored = await getBulkJobById(jobId);
    assert.ok(stored, `job ${jobId} should exist`);
    stored.control = {
      ...(stored.control ?? {}),
      stopRequested: true,
      stopMode: mode,
      stopRequestedAt: new Date().toISOString(),
    };
    stored.status = "pause_requested";
    stored.updatedAt = new Date().toISOString();
    await saveBulkJob(stored);
  }

  /** Mirrors the backend RESUME endpoint. */
  async function requestResume(jobId: string): Promise<void> {
    const stored = await getBulkJobById(jobId);
    assert.ok(stored, `job ${jobId} should exist`);
    stored.control = {
      ...(stored.control ?? {}),
      stopRequested: false,
      stopMode: undefined,
      resumedAt: new Date().toISOString(),
    };
    stored.status = "resuming";
    stored.updatedAt = new Date().toISOString();
    await saveBulkJob(stored);
  }

  // ---------------------------------------------------------------- spec constants

  await test("stopped confirmation message and rejection reasons match the specification", () => {
    assert.equal(
      STOPPED_CONFIRMATION_MESSAGE,
      "Generation has been stopped. Your completed images and remaining queue have been saved. You can review, regenerate or resume whenever you want.",
    );
    assert.deepEqual(
      REJECTION_REASONS.map((reason) => reason.label),
      [
        "Incorrect fabric type",
        "Wrong colour",
        "Incorrect texture",
        "Design or motif changed",
        "Incorrect saree draping",
        "Poor image quality",
        "Other",
      ],
    );
  });

  // ---------------------------------------------------------------- TEST 1

  await test("TEST 1: stopping after 5 of 20 images saves progress and never schedules the remaining 15", async () => {
    const jobId = "bulk-test1";
    await saveBulkJob(makeJob(jobId, 20));
    const stub = makeStub({
      onCall: async (_input, callNumber) => {
        if (callNumber === 5) await requestStop(jobId, "after_current");
      },
    });

    await processBulkJob(jobId, { executeGeneration: stub.executeGeneration });

    assert.equal(stub.calls.length, 5, "only the first 5 products may be scheduled");
    assert.deepEqual(
      stub.calls.map((call) => call.requestId),
      Array.from({ length: 5 }, (_, index) => `bulk:${jobId}:${jobId}-item-${index + 1}`),
    );

    const stored = await getBulkJobById(jobId);
    assert.ok(stored);
    assert.equal(stored.status, "paused");
    assert.equal(stored.control?.stopRequested, false, "stop request is acknowledged and cleared");
    assert.ok(stored.control?.pausedReason?.includes("Stopped after the current image"));

    const completed = stored.items.filter((item) => item.status === "completed");
    const queued = stored.items.filter((item) => item.status === "queued");
    assert.equal(completed.length, 5);
    assert.equal(queued.length, 15, "remaining 15 stay saved in the queue");
    for (const item of completed) {
      assert.ok(item.generatedImageUrl, "generated image reference saved immediately");
      assert.equal(item.versions?.length, 1);
      assert.equal(item.reviewStatus, "pending");
      assert.deepEqual(item.productImages, [
        `local://original-${item.index + 1}.jpg`,
      ], "original uploads preserved");
    }
    for (const item of queued) {
      assert.equal(item.generatedImageUrl, undefined);
      assert.equal(item.versions, undefined);
    }

    const counters = jobCounters(stored);
    assert.equal(counters.total, 20);
    assert.equal(counters.completed, 5);
    assert.equal(counters.pendingReview, 5);
    assert.equal(counters.approved, 0);
    assert.equal(counters.rejected, 0);
    assert.equal(counters.remaining, 15);
    assert.equal(counters.paused, 15);
  });

  // ---------------------------------------------------------------- TEST 2

  await test("TEST 2: resume processes only the 15 pending products and never regenerates the first 5", async () => {
    const jobId = "bulk-test1";
    const before = await getBulkJobById(jobId);
    assert.ok(before);
    const completedBefore: {
      id: string;
      generationId?: string;
      imageUrl?: string;
      versionId?: string;
    }[] = before.items.slice(0, 5).map((item) => ({
      id: item.id,
      generationId: item.generationId,
      imageUrl: item.generatedImageUrl,
      versionId: item.versions?.[0]?.id,
    }));
    assert.ok(completedBefore.every((entry) => entry.generationId && entry.imageUrl));

    await requestResume(jobId);
    const stub = makeStub({ imagePrefix: "resumed" });
    await processBulkJob(jobId, { executeGeneration: stub.executeGeneration });

    assert.equal(stub.calls.length, 15, "only the pending products are generated");
    assert.deepEqual(
      stub.calls.map((call) => call.requestId),
      Array.from({ length: 15 }, (_, index) => `bulk:${jobId}:${jobId}-item-${index + 6}`),
    );

    const stored = await getBulkJobById(jobId);
    assert.ok(stored);
    assert.equal(stored.status, "completed");
    assert.equal(stored.items.filter((item) => item.status === "completed").length, 20);

    for (const previous of completedBefore) {
      const item: BulkItem | undefined = stored.items.find((entry) => entry.id === previous.id);
      assert.ok(item);
      assert.equal(item.generationId, previous.generationId, "completed product is not regenerated");
      assert.equal(item.generatedImageUrl, previous.imageUrl);
      assert.equal(item.versions?.length, 1, "no duplicate version created");
      assert.equal(item.versions?.[0]?.id, previous.versionId);
    }

    const generationIds = stored.items.map((item) => item.generationId);
    assert.equal(new Set(generationIds).size, 20, "no duplicate output generation");
    const counters = jobCounters(stored);
    assert.equal(counters.completed, 20);
    assert.equal(counters.pendingReview, 20);
    assert.equal(counters.remaining, 0);
  });

  // ---------------------------------------------------------------- TEST 3

  await test("TEST 3: rejected image is excluded from approved exports and barcode naming is preserved", async () => {
    const jobId = "bulk-test1";
    const job = await getBulkJobById(jobId);
    assert.ok(job);

    const approvedItem = job.items[0];
    const rejectedItem = job.items[1];
    const approvedVersion = approvedItem.versions?.[0];
    assert.ok(approvedVersion);
    assert.ok(rejectedItem.versions?.[0]);

    approveItemVersion(approvedItem);
    rejectItem(rejectedItem, "incorrect_fabric_type", "Turned cotton into tissue");
    approvedItem.barcode = "4A1765";
    rejectedItem.barcode = "5A2081";
    await saveBulkJob(job);

    const stored = await getBulkJobById(jobId);
    assert.ok(stored);
    const approved = stored.items[0];
    const rejected = stored.items[1];

    assert.equal(approved.reviewStatus, "approved");
    assert.equal(approved.approvedVersionId, approvedVersion.id);
    assert.deepEqual(approvedImageUrls(approved), approvedVersion.imageUrls);
    assert.equal(approved.approvedImageUrl, approvedVersion.imageUrls[0]);

    assert.equal(rejected.reviewStatus, "rejected");
    assert.equal(rejected.rejectionReason, "incorrect_fabric_type");
    assert.equal(rejected.rejectionNote, "Turned cotton into tissue");
    assert.deepEqual(approvedImageUrls(rejected), [], "rejected image is excluded from exports");
    assert.equal(rejected.approvedImageUrl, undefined);
    assert.deepEqual(
      rejected.productImages,
      ["local://original-2.jpg"],
      "original upload is preserved on rejection",
    );

    const uploadable = uploadableApprovedItems(stored);
    assert.deepEqual(
      uploadable.map((item) => item.id),
      [approved.id],
      "only approved images are upload candidates",
    );

    const counters = jobCounters(stored);
    assert.equal(counters.approved, 1);
    assert.equal(counters.rejected, 1);
    assert.equal(counters.pendingReview, 18);
    assert.equal(counters.regenerationRequired, 1);

    // Barcode-based naming rules (FABRICS: 4A1765_1.JPG, SAREES: 5A2081_1..3.JPG).
    assert.equal(approvedImageFileName(approved, 0), "4A1765_1.JPG");
    assert.equal(approvedImageFileName(approved, 1), "4A1765_2.JPG");
    assert.equal(approvedImageFileName(rejected, 0), "5A2081_1.JPG");
    assert.equal(approvedImageFileName(rejected, 2), "5A2081_3.JPG");
  });

  // ---------------------------------------------------------------- TEST 4

  await test("TEST 4: regenerate keeps the previous output, uses the original source and never touches the original", async () => {
    const jobId = "bulk-test1";
    const stored = await getBulkJobById(jobId);
    assert.ok(stored);
    const target = stored.items[1];
    const originalSources = [...target.productImages];
    const previousVersion = target.versions?.[0];
    const previousVersions = target.versions?.length ?? 0;
    assert.ok(previousVersion);

    requestItemRegeneration(target, "incorrect_fabric_type");
    await saveBulkJob(stored);

    const stub = makeStub({ imagePrefix: "regenerated" });
    await processRegenerationJob(jobId, target.id, { executeGeneration: stub.executeGeneration });

    assert.deepEqual(
      stub.calls.map((call) => call.requestId),
      [`bulk:${jobId}:${target.id}:regen:1`],
      "regeneration uses its own internal generation id",
    );
    assert.deepEqual(
      stub.calls[0].productImages,
      originalSources,
      "the original uploaded image is the primary reference",
    );
    assert.equal(stub.calls[0].generationMode, "reference");

    const after = await getBulkJobById(jobId);
    assert.ok(after);
    const item = after.items[1];
    assert.deepEqual(item.productImages, originalSources, "original source is unchanged");
    assert.equal(item.versions?.length, previousVersions + 1, "version history is kept internally");

    const superseded = item.versions?.[0];
    assert.ok(superseded);
    assert.equal(superseded.status, "superseded");
    assert.deepEqual(
      superseded.imageUrls,
      previousVersion.imageUrls,
      "previously generated image is preserved",
    );

    const replacement = activeVersion(item);
    assert.ok(replacement);
    assert.equal(replacement.version, 2);
    assert.equal(replacement.source, "regenerate");
    assert.equal(replacement.reason, "incorrect_fabric_type");
    assert.notEqual(replacement.id, previousVersion.id);
    assert.notEqual(replacement.imageUrls[0], previousVersion.imageUrls[0]);

    assert.equal(item.status, "completed");
    assert.equal(item.reviewStatus, "pending", "replacement awaits review before approving");
    assert.equal(item.approvedImageUrl, undefined, "replacement is never auto-approved");
    assert.equal(item.regenerateRequested, false);
    assert.equal(item.retryCount, 1);

    // The already approved product keeps its approval untouched.
    assert.equal(after.items[0].reviewStatus, "approved");
    assert.equal(after.items[0].approvedVersionId, after.items[0].versions?.[0]?.id);
  });

  // ---------------------------------------------------------------- TEST 5

  await test("TEST 5: immediate pause during an in-flight request finishes it safely and quarantines the result", async () => {
    const jobId = "bulk-test5";
    await saveBulkJob(makeJob(jobId, 3));
    const stub = makeStub({
      onCall: async (_input, callNumber) => {
        if (callNumber === 1) await requestStop(jobId, "immediate");
      },
    });

    await processBulkJob(jobId, { executeGeneration: stub.executeGeneration });
    assert.equal(stub.calls.length, 1, "no further requests are scheduled after the in-flight one");

    const paused = await getBulkJobById(jobId);
    assert.ok(paused);
    assert.equal(paused.status, "paused");
    assert.ok(paused.control?.pausedReason?.includes("Paused immediately"));

    const firstItem = paused.items[0];
    const firstGenerationId = firstItem.generationId;
    assert.equal(firstItem.status, "completed", "in-flight result is preserved, not discarded");
    assert.equal(firstItem.versions?.length, 1);
    const quarantined = firstItem.versions?.[0];
    assert.ok(quarantined);
    assert.equal(quarantined.quarantined, true, "result is quarantined for review");
    assert.ok(quarantined.quarantineReason?.includes("immediate pause"));
    assert.equal(firstItem.reviewStatus, "pending");
    assert.deepEqual(
      paused.items.slice(1).map((item) => item.status),
      ["queued", "queued"],
      "remaining queue is saved",
    );
    const counters = jobCounters(paused);
    assert.equal(counters.completed, 1);
    assert.equal(counters.remaining, 2);
    assert.equal(counters.paused, 2);

    await requestResume(jobId);
    const resumeStub = makeStub({ imagePrefix: "resumed" });
    await processBulkJob(jobId, { executeGeneration: resumeStub.executeGeneration });
    assert.equal(resumeStub.calls.length, 2);

    const finished = await getBulkJobById(jobId);
    assert.ok(finished);
    assert.equal(finished.status, "completed");
    assert.equal(finished.items[0].versions?.length, 1, "quarantined output is preserved");
    assert.equal(finished.items[0].generationId, firstGenerationId);
    assert.equal(finished.items.filter((item) => item.status === "completed").length, 3);
  });

  await test("lease prevents two workers from processing the same batch at the same time", async () => {
    const jobId = "bulk-test-lease";
    await saveBulkJob(makeJob(jobId, 2));
    const first = await acquireJobLease(jobId, "other-live-worker");
    assert.ok(first);
    assert.equal(await acquireJobLease(jobId, "second-worker"), null);

    const stub = makeStub();
    await processBulkJob(jobId, { executeGeneration: stub.executeGeneration });
    assert.equal(stub.calls.length, 0, "a batch owned by another live worker is skipped");
    const stored = await getBulkJobById(jobId);
    assert.equal(stored?.status, "queued");
    assert.equal(stored?.items.filter((item) => item.status === "queued").length, 2);
  });

  // ---------------------------------------------------------------- TEST 6

  await test("TEST 6: after a restart the interrupted batch recovers without regenerating completed products", async () => {
    const jobId = "bulk-test6";
    const job = makeJob(jobId, 3);
    job.status = "processing";
    job.lease = {
      owner: "dead-worker",
      heartbeatAt: NOW,
      expiresAt: "2020-01-01T00:00:00.000Z",
    };
    const done = job.items[0];
    done.status = "completed";
    done.reviewStatus = "pending";
    done.uploadState = "not_uploaded";
    recordGeneratedVersion(done, {
      generationId: "gen-existing",
      imageUrls: ["local://existing-output.jpg"],
      source: "initial",
      requestId: `bulk:${jobId}:${done.id}`,
    });
    job.items[1].status = "processing";
    job.items[1].stage = "Generating image";
    await saveBulkJob(job);

    const recovery = await recoverInterruptedJobs({ enqueue: false });
    assert.ok(recovery.recovered.includes(jobId), "interrupted job is recovered");

    const recovered = await getBulkJobById(jobId);
    assert.ok(recovered);
    assert.equal(recovered.lease, undefined, "stale lease is cleared");
    assert.equal(recovered.items[0].status, "completed");
    assert.equal(recovered.items[0].generationId, "gen-existing");
    assert.equal(recovered.items[0].versions?.length, 1);
    assert.equal(recovered.items[1].status, "queued", "mid-flight product returns to the queue");
    assert.equal(recovered.items[1].stage, undefined);

    const stub = makeStub({ imagePrefix: "resumed" });
    await processBulkJob(jobId, { executeGeneration: stub.executeGeneration });
    assert.deepEqual(
      stub.calls.map((call) => call.requestId),
      [`bulk:${jobId}:${job.items[1].id}`, `bulk:${jobId}:${job.items[2].id}`],
      "only interrupted and pending products are generated",
    );

    const finished = await getBulkJobById(jobId);
    assert.ok(finished);
    assert.equal(finished.status, "completed");
    assert.equal(finished.items[0].generationId, "gen-existing");
    assert.equal(finished.items[0].versions?.length, 1, "completed product is not regenerated");
    assert.equal(finished.items.filter((item) => item.status === "completed").length, 3);
  });

  // ---------------------------------------------------------------- TEST 7

  await test("TEST 7: manual approval mode uploads only approved images; uploaded copies rejected later are flagged", async () => {
    const jobId = "bulk-test7";
    const job = makeJob(jobId, 3);
    job.uploadMode = "manual";
    const [approved, rejected, pending] = job.items;
    for (const item of job.items) {
      item.status = "completed";
      item.uploadState = "not_uploaded";
      recordGeneratedVersion(item, {
        generationId: `gen-${item.id}`,
        imageUrls: [`local://output-${item.id}.jpg`],
        source: "initial",
        requestId: `bulk:${jobId}:${item.id}`,
      });
    }
    approveItemVersion(approved);
    rejectItem(rejected, "design_or_motif_changed");
    await saveBulkJob(job);

    assert.deepEqual(
      uploadableApprovedItems(job).map((item) => item.id),
      [approved.id],
      "only the approved product is eligible for upload",
    );

    const rejectedUpload = await uploadApprovedItem(job, rejected);
    assert.equal(rejectedUpload.ok, false);
    assert.match(rejectedUpload.error ?? "", /Only approved images/);
    const pendingUpload = await uploadApprovedItem(job, pending);
    assert.equal(pendingUpload.ok, false, "unreviewed images are never uploaded in manual mode");

    // Explicitly selecting rejected / unreviewed ids uploads nothing.
    const result = await uploadApprovedItems(job, { itemIds: [rejected.id, pending.id] });
    assert.equal(result.uploaded, 0);
    assert.equal(result.failed, 0);
    assert.equal(result.skipped, 1);

    const stored = await getBulkJobById(jobId);
    assert.ok(stored);
    assert.ok(stored.items.every((item) => !isItemUploaded(item)), "nothing was uploaded");
    assert.deepEqual(
      approvedImageUrls(stored.items[1]),
      [],
      "rejected product exposes no downloadable approved image",
    );

    // Rejecting an image after it was uploaded must not silently delete the R2 object.
    const uploaded = stored.items[0];
    uploaded.uploadState = "uploaded";
    uploaded.uploadedKey = "approved/4A/4A1765_1.JPG";
    uploaded.uploadedKeys = [uploaded.uploadedKey];
    uploaded.uploadedUrl = "https://cdn.example.com/approved/4A/4A1765_1.JPG";
    uploaded.uploadedAt = NOW;
    uploaded.uploadFlagged = false;
    rejectItem(uploaded, "wrong_colour");

    assert.equal(uploaded.reviewStatus, "rejected");
    assert.equal(uploaded.uploadState, "uploaded", "Cloudflare object is still recorded");
    assert.equal(uploaded.uploadedKey, "approved/4A/4A1765_1.JPG", "R2 key is kept for explicit removal");
    assert.equal(uploaded.uploadFlagged, true);
    assert.match(uploaded.uploadFlagReason ?? "", /Cloudflare R2/);
    assert.deepEqual(approvedImageUrls(uploaded), [], "flagged image is excluded from exports");

    // Approving the same uploaded image again clears the flag without re-uploading.
    approveItemVersion(uploaded);
    assert.equal(uploaded.uploadFlagged, false);
    assert.equal(uploaded.uploadState, "uploaded");
    assert.equal(uploaded.uploadedKey, "approved/4A/4A1765_1.JPG");
  });

  // ---------------------------------------------------------------- §6 fidelity rules

  await test("fabric fidelity: cotton must not turn into tissue-like metallic, sheer or stiff fabric", () => {
    const expected = {
      category: "cotton fabric",
      primaryColor: "indigo",
      fabricTexture: "matte cotton weave with soft natural folds",
    };
    const matching = evaluateCategoryFidelity({
      productKind: "fabric",
      fabricType: "cotton",
      expected,
      observed: { ...expected },
    });
    assert.equal(matching.critical, false);
    assert.deepEqual(matching.issues, []);

    const converted = evaluateCategoryFidelity({
      productKind: "fabric",
      fabricType: "cotton",
      expected,
      observed: {
        category: "tissue fabric",
        primaryColor: "indigo",
        fabricTexture: "shiny metallic tissue with glossy finish",
      },
    });
    assert.equal(converted.critical, true);
    assert.ok(converted.issues.some((issue) => /tissue-like metallic/i.test(issue)));
    assert.ok(converted.issues.some((issue) => /matte to shiny/i.test(issue)));

    const sheer = evaluateCategoryFidelity({
      productKind: "fabric",
      fabricType: "cotton",
      expected: {
        category: "cotton fabric",
        primaryColor: "indigo",
        fabricTexture: "opaque matte cotton weave",
      },
      observed: {
        primaryColor: "indigo",
        fabricTexture: "sheer transparent cotton with stiff folds",
      },
    });
    assert.equal(sheer.critical, true);
    assert.ok(sheer.issues.some((issue) => /transparent\/sheer/i.test(issue)));
    assert.ok(sheer.issues.some((issue) => /stiff/i.test(issue)));

    const wrongFabric = evaluateCategoryFidelity({
      productKind: "fabric",
      fabricType: "georgette",
      expected: {
        category: "georgette fabric",
        fabricTexture: "flowing georgette",
      },
      observed: {
        fabricTexture: "crisp silk",
      },
    });
    assert.equal(wrongFabric.critical, true);
    assert.ok(wrongFabric.issues.some((issue) => /actual fabric type differs/i.test(issue)));
  });

  await test("saree fidelity: border, pallu, motifs, zari and design identity must stay identical", () => {
    const expected = {
      category: "silk saree",
      primaryColor: "royal blue",
      borderColor: "gold",
      borderDesign: "temple zari border",
      palluColor: "gold",
      palluDesign: "peacock zari pallu",
      motifs: "floral butta motifs",
      decorativeDetails: "zari embroidery",
    };
    const identical = evaluateCategoryFidelity({
      productKind: "saree",
      expected,
      observed: { ...expected },
    });
    assert.equal(identical.critical, false);
    assert.deepEqual(identical.issues, []);

    const altered = evaluateCategoryFidelity({
      productKind: "saree",
      expected,
      observed: {
        ...expected,
        borderColor: "silver",
        palluDesign: "plain",
        motifs: "geometric print",
      },
    });
    assert.equal(altered.critical, true);
    assert.ok(altered.issues.some((issue) => /Border colour was altered/i.test(issue)));
    assert.ok(altered.issues.some((issue) => /Pallu design was altered/i.test(issue)));
    assert.ok(altered.issues.some((issue) => /Motifs was altered/i.test(issue)));

    const addedZari = evaluateCategoryFidelity({
      productKind: "saree",
      expected: {
        category: "cotton saree",
        primaryColor: "emerald green",
        borderColor: "green",
        borderDesign: "plain woven border",
        palluDesign: "plain woven pallu",
        motifs: "checks",
        decorativeDetails: "plain woven cotton",
      },
      observed: {
        category: "cotton saree",
        primaryColor: "emerald green",
        borderColor: "green",
        borderDesign: "plain woven border",
        palluDesign: "plain woven pallu",
        motifs: "checks",
        decorativeDetails: "heavy zari embroidery and sequin work",
      },
    });
    assert.equal(addedZari.critical, true);
    assert.ok(addedZari.issues.some((issue) => /introduces new zari\/embroidery/i.test(issue)));
  });

  await test("images that failed the fidelity check cannot be approved until regenerated", () => {
    const job = makeJob("bulk-test-fidelity", 1);
    const item = job.items[0];
    item.status = "completed";
    const version = recordGeneratedVersion(item, {
      generationId: "gen-fidelity",
      imageUrls: ["local://fidelity-failed.jpg"],
      source: "initial",
      fidelityCheck: {
        checked: true,
        passed: false,
        issues: ["The fabric appears to have been converted into a tissue-like metallic finish."],
      },
    });

    const blocked = isValidVersionForApproval(item);
    assert.equal(blocked.ok, false);
    if (!blocked.ok) {
      assert.equal(blocked.code, "fidelity_failed");
      assert.match(blocked.error, /fidelity check/i);
    }

    version.fidelityCheck = { checked: true, passed: true, issues: [], score: 1 };
    const allowed = isValidVersionForApproval(item);
    assert.equal(allowed.ok, true);
  });
}

async function main(): Promise<void> {
  const originalCwd = process.cwd();
  const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), "weavevision-bulk-test-"));
  process.chdir(tempDir);
  delete process.env.MONGODB_URI;
  delete process.env.REDIS_URL;

  let failure: unknown = null;
  try {
    await runSuite();
  } catch (error) {
    failure = error;
  } finally {
    process.chdir(originalCwd);
    try {
      fs.rmSync(tempDir, { recursive: true, force: true });
    } catch {
      // Windows can keep a handle briefly; the temp folder is safe to leave behind.
    }
  }

  if (failure) {
    console.error(failure);
    process.exitCode = 1;
    return;
  }
  console.log(`bulk review tests passed (${passed} checks)`);
}

void main();
