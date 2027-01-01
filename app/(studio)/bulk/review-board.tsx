"use client";

/* eslint-disable @next/next/no-img-element */
import { useMemo, useState } from "react";
import {
  AlertTriangle,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  CloudOff,
  Download,
  History,
  Play,
  RefreshCw,
  RotateCcw,
  Square,
  Trash2,
  UploadCloud,
  XCircle,
} from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button, buttonVariants } from "@/components/ui/button";
import { Dialog } from "@/components/ui/dialog";
import { Select, Textarea } from "@/components/ui/input";
import { Spinner } from "@/components/ui/spinner";
import {
  REJECTION_REASONS,
  STOPPED_CONFIRMATION_MESSAGE,
  activeVersion,
  generatedImageUrl,
  isJobFinishedStatus,
  isJobRunningStatus,
  isRejectionReasonId,
  itemVersions,
  jobCounters,
  rejectionReasonLabel,
  uploadableApprovedItems,
  type RejectionReasonId,
} from "@/lib/catalog-review";
import type { BulkItem, BulkJobRecord, BulkStopMode, BulkUploadMode } from "@/lib/types";
import { cn } from "@/lib/utils";

export type ControlPayload = {
  action: "stop" | "resume" | "cancel" | "upload_mode";
  mode?: BulkStopMode;
  confirm?: boolean;
  deleteCompleted?: boolean;
  uploadMode?: BulkUploadMode;
};

export type ReviewPayload = {
  action: "approve" | "reject" | "regenerate" | "remove_upload";
  itemId: string;
  versionId?: string;
  reason?: string;
  note?: string;
};

type Tone = "default" | "accent" | "success" | "warning" | "danger";
type PreviewFilter = "all" | "pending" | "approved" | "rejected" | "processing";

const PAGE_SIZE = 12;

const KIND_LABEL: Record<string, string> = {
  saree: "Saree",
  fabric: "Fabric",
  "other-textile": "Other textile",
};

function categoryLabel(item: BulkItem): string {
  const kind = item.productKind ? KIND_LABEL[item.productKind] : "";
  const analysis = item.analysis?.category?.trim() ?? "";
  if (kind && analysis && analysis.toLowerCase() !== kind.toLowerCase()) return `${kind} · ${analysis}`;
  return kind || analysis || "—";
}

function generationState(item: BulkItem): { label: string; tone: Tone } {
  if (item.status === "processing") {
    return { label: item.stage ? `${item.stage}…` : "Generating…", tone: "accent" };
  }
  if (item.status === "completed" || item.status === "analyzed") {
    return { label: "Generated", tone: "success" };
  }
  if (item.status === "failed") return { label: "Failed", tone: "danger" };
  if (item.status === "needs_review") return { label: "Needs review", tone: "warning" };
  if (item.status === "skipped") return { label: "Skipped", tone: "default" };
  return { label: "Queued", tone: "default" };
}

function approvalState(item: BulkItem): { label: string; tone: Tone } {
  if (item.reviewStatus === "approved") return { label: "Approved", tone: "success" };
  if (item.reviewStatus === "rejected") return { label: "Rejected", tone: "danger" };
  if (item.status === "completed") return { label: "Pending review", tone: "warning" };
  return { label: "Not generated", tone: "default" };
}

function matchesFilter(item: BulkItem, filter: PreviewFilter): boolean {
  if (filter === "all") return true;
  if (filter === "processing") return item.status === "processing";
  if (item.status !== "completed") return false;
  if (filter === "approved") return item.reviewStatus === "approved";
  if (filter === "rejected") return item.reviewStatus === "rejected";
  return item.reviewStatus !== "approved" && item.reviewStatus !== "rejected";
}

function CounterTile({
  label,
  value,
  tone = "default",
}: {
  label: string;
  value: number;
  tone?: Tone;
}) {
  const toneClass: Record<Tone, string> = {
    default: "text-[var(--ink)]",
    accent: "text-[var(--accent-strong)]",
    success: "text-emerald-600 dark:text-emerald-400",
    warning: "text-amber-600 dark:text-amber-400",
    danger: "text-[var(--danger)]",
  };
  return (
    <div className="rounded-xl border border-[var(--border)] bg-[var(--surface)] px-3 py-2">
      <p className="text-[9px] font-semibold uppercase tracking-[0.14em] text-[var(--muted-2)]">
        {label}
      </p>
      <p className={cn("font-display mt-0.5 text-xl leading-none", toneClass[tone])}>{value}</p>
    </div>
  );
}

/**
 * Live generation control, counters dashboard and per-product review board for
 * one bulk catalog job. All numbers come from the persisted job record so the
 * UI always mirrors the real backend queue state.
 */
export function JobReviewBoard({
  job,
  queueReady,
  busy,
  onControl,
  onReview,
  onUpload,
}: {
  job: BulkJobRecord;
  queueReady: boolean;
  busy: boolean;
  onControl: (jobId: string, payload: ControlPayload) => void | Promise<void>;
  onReview: (jobId: string, payload: ReviewPayload) => void | Promise<void>;
  onUpload: (jobId: string) => void | Promise<void>;
}) {
  const [stopMode, setStopMode] = useState<BulkStopMode>("after_current");
  const [filter, setFilter] = useState<PreviewFilter>("all");
  const [query, setQuery] = useState("");
  const [limit, setLimit] = useState(PAGE_SIZE);
  const [expanded, setExpanded] = useState<Record<string, boolean>>({});
  const [rejectTarget, setRejectTarget] = useState<{ itemId: string; label: string; barcode?: string } | null>(
    null,
  );
  const [rejectReason, setRejectReason] = useState<RejectionReasonId>("incorrect_fabric_type");
  const [rejectNote, setRejectNote] = useState("");
  const [cancelOpen, setCancelOpen] = useState(false);
  const [deleteCompleted, setDeleteCompleted] = useState(false);

  const counters = jobCounters(job);
  const running = isJobRunningStatus(job.status);
  const pausePending = job.status === "pause_requested";
  const cancelling = job.status === "cancelling";
  const paused = job.status === "paused";
  const finished = isJobFinishedStatus(job.status);
  const uploadMode: BulkUploadMode = job.uploadMode ?? "manual";
  const approvedCount = counters.approved;
  const uploadableCount = uploadableApprovedItems(job).length;
  const uploadDoneCount = job.items.filter((item) => item.uploadState === "uploaded").length;
  const flaggedCount = job.items.filter((item) => item.uploadFlagged).length;

  const previewItems = useMemo(() => {
    const search = query.trim().toLowerCase();
    return job.items.filter((item) => {
      const hasImage = Boolean(generatedImageUrl(item));
      const relevant =
        hasImage || item.status === "processing" || item.status === "needs_review" || item.status === "failed";
      if (!relevant) return false;
      if (!matchesFilter(item, filter)) return false;
      if (!search) return true;
      const haystack = [item.barcode, item.label, item.sourceFolder, item.analysis?.category]
        .filter(Boolean)
        .join(" ")
        .toLowerCase();
      return haystack.includes(search);
    });
  }, [job.items, filter, query]);

  const visibleItems = previewItems.slice(0, limit);

  function toggleHistory(itemId: string) {
    setExpanded((previous) => ({ ...previous, [itemId]: !previous[itemId] }));
  }

  function openReject(item: BulkItem) {
    setRejectTarget({ itemId: item.id, label: item.label, barcode: item.barcode });
    setRejectReason("incorrect_fabric_type");
    setRejectNote("");
  }

  function confirmReject() {
    if (!rejectTarget) return;
    const target = rejectTarget;
    setRejectTarget(null);
    void onReview(job.id, {
      action: "reject",
      itemId: target.itemId,
      reason: rejectReason,
      note: rejectNote.trim() || undefined,
    });
  }

  function confirmCancel() {
    setCancelOpen(false);
    void onControl(job.id, { action: "cancel", confirm: true, deleteCompleted });
  }

  return (
    <div className="mt-3 space-y-3">
      {/* Live counters dashboard */}
      <div>
        <p className="mb-1.5 text-[9px] font-semibold uppercase tracking-[0.16em] text-[var(--muted-2)]">
          Live queue dashboard
        </p>
        <div className="grid grid-cols-3 gap-1.5 sm:grid-cols-5 lg:grid-cols-9">
          <CounterTile label="Total" value={counters.total} />
          <CounterTile label="Pending" value={counters.pending} />
          <CounterTile label="Processing" value={counters.processing} tone="accent" />
          <CounterTile label="Generated" value={counters.generated} />
          <CounterTile label="Approved" value={counters.approved} tone="success" />
          <CounterTile label="Rejected" value={counters.rejected} tone="danger" />
          <CounterTile label="Rejected / regen" value={counters.regenerationRequired} tone="warning" />
          <CounterTile label="Failed" value={counters.failed} tone="danger" />
          <CounterTile label="Paused" value={counters.paused} tone="warning" />
        </div>
        <p className="mt-1.5 text-[10px] leading-relaxed text-[var(--muted)]">
          Completed: {counters.completed} · Approved: {counters.approved} · Rejected: {counters.rejected} ·
          Pending review: {counters.pendingReview} · Remaining: {counters.remaining}
          {counters.failed > 0 ? ` · Failed: ${counters.failed}` : ""}
          {counters.skipped > 0 ? ` · Skipped: ${counters.skipped}` : ""}
          {counters.needsReview > 0 ? ` · Needs review: ${counters.needsReview}` : ""}
        </p>
      </div>

      {/* Generation controls */}
      <div className="rounded-2xl border border-[var(--border)] bg-[var(--surface-2)]/60 p-3">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div className="min-w-0">
            <p className="text-[9px] font-semibold uppercase tracking-[0.16em] text-[var(--muted-2)]">
              Generation control
            </p>
            <p className="mt-0.5 text-[11px] leading-relaxed text-[var(--muted)]">
              Stop pauses the batch safely — completed images and the remaining queue are kept, so
              you can review, regenerate and resume without losing work.
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-1.5">
            {approvedCount > 0 ? (
              <a
                href={`/api/bulk/${job.id}/zip`}
                download
                className={cn(buttonVariants({ variant: "outline", size: "sm" }), "h-8 gap-1.5 px-3 text-[11px]")}
              >
                <Download className="h-3.5 w-3.5" />
                Download Approved ZIP ({approvedCount})
              </a>
            ) : null}
            {!finished ? (
              <Button
                size="sm"
                variant="destructive"
                className="h-8 gap-1.5 px-3 text-[11px]"
                onClick={() => {
                  setDeleteCompleted(false);
                  setCancelOpen(true);
                }}
                disabled={busy || cancelling}
              >
                <Trash2 className="h-3.5 w-3.5" />
                {cancelling ? "Cancelling…" : "Cancel Batch"}
              </Button>
            ) : null}
          </div>
        </div>

        {/* Running: stop options */}
        {running || pausePending ? (
          <div className="mt-3 space-y-2">
            <div className="grid gap-2 sm:grid-cols-2">
              <button
                type="button"
                onClick={() => setStopMode("after_current")}
                className={cn(
                  "rounded-xl border px-3 py-2 text-left transition",
                  stopMode === "after_current"
                    ? "border-[var(--accent)] bg-[var(--accent-soft)]"
                    : "border-[var(--border)] bg-[var(--surface)] hover:border-[var(--border-strong)]",
                )}
                aria-pressed={stopMode === "after_current"}
              >
                <span className="block text-[10px] font-semibold uppercase tracking-[0.1em] text-[var(--ink)]">
                  Stop generation after current image
                </span>
                <span className="mt-0.5 block text-[10px] leading-relaxed text-[var(--muted)]">
                  Finish the product being generated, save its output, then pause before starting the
                  next product.
                </span>
              </button>
              <button
                type="button"
                onClick={() => setStopMode("immediate")}
                className={cn(
                  "rounded-xl border px-3 py-2 text-left transition",
                  stopMode === "immediate"
                    ? "border-[var(--accent)] bg-[var(--accent-soft)]"
                    : "border-[var(--border)] bg-[var(--surface)] hover:border-[var(--border-strong)]",
                )}
                aria-pressed={stopMode === "immediate"}
              >
                <span className="block text-[10px] font-semibold uppercase tracking-[0.1em] text-[var(--ink)]">
                  Immediate pause
                </span>
                <span className="mt-0.5 block text-[10px] leading-relaxed text-[var(--muted)]">
                  Stop scheduling new requests immediately. A request already in flight that the
                  provider cannot cancel finishes safely and is kept for review.
                </span>
              </button>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              {pausePending ? (
                <span className="flex items-center gap-2 rounded-full bg-amber-500/10 px-3 py-1.5 text-[11px] font-medium text-amber-700 dark:text-amber-300">
                  <Spinner className="h-3.5 w-3.5" />
                  Stop requested — pausing at the next safe point ({job.control?.stopMode === "immediate" ? "immediate pause" : "after current image"})
                </span>
              ) : (
                <Button
                  variant="destructive"
                  className="h-9 gap-2 border border-[var(--danger)]/30 px-4 text-xs font-semibold"
                  onClick={() => void onControl(job.id, { action: "stop", mode: stopMode })}
                  disabled={busy || cancelling}
                >
                  <Square className="h-3.5 w-3.5" />
                  STOP GENERATION
                  <span className="text-[10px] font-normal opacity-80">
                    ({stopMode === "immediate" ? "immediate pause" : "after current image"})
                  </span>
                </Button>
              )}
              {paused || pausePending ? (
                <Button
                  size="sm"
                  className="h-8 gap-1.5 px-3 text-[11px]"
                  onClick={() => void onControl(job.id, { action: "resume" })}
                  disabled={busy || !queueReady}
                >
                  <Play className="h-3.5 w-3.5" />
                  RESUME GENERATION
                </Button>
              ) : null}
              {!queueReady ? (
                <span className="text-[10px] text-[var(--danger)]">
                  Redis queue is not configured; resume needs REDIS_URL and the worker.
                </span>
              ) : null}
            </div>
          </div>
        ) : null}

        {/* Paused: resume controls */}
        {paused && !running ? (
          <div className="mt-3 space-y-2">
            <div className="flex flex-wrap items-center gap-2">
              <Button
                className="h-9 gap-2 px-4 text-xs font-semibold"
                onClick={() => void onControl(job.id, { action: "resume" })}
                disabled={busy || !queueReady}
              >
                <Play className="h-3.5 w-3.5" />
                RESUME GENERATION
              </Button>
              {!queueReady ? (
                <span className="text-[10px] text-[var(--danger)]">
                  Redis queue is not configured; resume needs REDIS_URL and the worker.
                </span>
              ) : null}
            </div>
            <p className="rounded-xl border border-amber-500/30 bg-amber-500/10 px-3 py-2 text-[11px] leading-relaxed text-amber-800 dark:text-amber-200">
              {STOPPED_CONFIRMATION_MESSAGE}
            </p>
            <p className="text-[10px] leading-relaxed text-[var(--muted-2)]">
              Resume continues the pending products only. Completed products are not regenerated and
              existing generated files are not duplicated. Previously selected generation settings are
              kept.
            </p>
          </div>
        ) : null}

        {/* Finished state hint */}
        {finished ? (
          <p className="mt-3 flex items-center gap-1.5 text-[11px] text-[var(--muted)]">
            {job.status === "cancelled" ? (
              <>
                <XCircle className="h-3.5 w-3.5 text-[var(--muted-2)]" />
                This batch was cancelled. Completed images were kept unless you chose to delete them.
              </>
            ) : (
              <>
                <CheckCircle2 className="h-3.5 w-3.5 text-emerald-600 dark:text-emerald-400" />
                Generation finished. Review each product below, approve or reject it, and regenerate
                anything that does not match the original product.
              </>
            )}
          </p>
        ) : null}

        {/* Upload controls */}
        <div className="mt-3 border-t border-[var(--border)] pt-3">
          <div className="flex flex-wrap items-start justify-between gap-2">
            <div>
              <p className="text-[9px] font-semibold uppercase tracking-[0.16em] text-[var(--muted-2)]">
                Cloudflare R2 upload
              </p>
              <p className="mt-0.5 text-[10px] leading-relaxed text-[var(--muted)]">
                Only approved images are ever uploaded or exported. Rejected and unreviewed images are
                skipped.
              </p>
            </div>
            <div className="flex flex-wrap items-center gap-1.5">
              <Button
                size="sm"
                variant="outline"
                className="h-8 gap-1.5 px-3 text-[11px]"
                onClick={() => void onUpload(job.id)}
                disabled={busy || uploadableCount === 0}
                title={
                  uploadableCount === 0
                    ? "Approve images first. Only approved images can be uploaded."
                    : `Upload ${uploadableCount} approved image(s) to Cloudflare R2`
                }
              >
                {busy ? <Spinner className="h-3.5 w-3.5" /> : <UploadCloud className="h-3.5 w-3.5" />}
                Upload approved images{uploadableCount > 0 ? ` (${uploadableCount})` : ""}
              </Button>
            </div>
          </div>
          <div className="mt-2 grid gap-2 sm:grid-cols-2">
            <button
              type="button"
              onClick={() => void onControl(job.id, { action: "upload_mode", uploadMode: "auto" })}
              disabled={busy}
              className={cn(
                "rounded-xl border px-3 py-2 text-left transition disabled:opacity-60",
                uploadMode === "auto"
                  ? "border-[var(--accent)] bg-[var(--accent-soft)]"
                  : "border-[var(--border)] bg-[var(--surface)] hover:border-[var(--border-strong)]",
              )}
              aria-pressed={uploadMode === "auto"}
            >
              <span className="block text-[10px] font-semibold uppercase tracking-[0.1em] text-[var(--ink)]">
                A. Upload approved images automatically
              </span>
              <span className="mt-0.5 block text-[10px] leading-relaxed text-[var(--muted)]">
                Each image is uploaded to Cloudflare R2 the moment you approve it. Rejected images are
                never uploaded.
              </span>
            </button>
            <button
              type="button"
              onClick={() => void onControl(job.id, { action: "upload_mode", uploadMode: "manual" })}
              disabled={busy}
              className={cn(
                "rounded-xl border px-3 py-2 text-left transition disabled:opacity-60",
                uploadMode === "manual"
                  ? "border-[var(--accent)] bg-[var(--accent-soft)]"
                  : "border-[var(--border)] bg-[var(--surface)] hover:border-[var(--border-strong)]",
              )}
              aria-pressed={uploadMode === "manual"}
            >
              <span className="block text-[10px] font-semibold uppercase tracking-[0.1em] text-[var(--ink)]">
                B. Upload approved images manually after review
              </span>
              <span className="mt-0.5 block text-[10px] leading-relaxed text-[var(--muted)]">
                Nothing is uploaded until you press “Upload approved images”. Unreviewed images are
                never uploaded.
              </span>
            </button>
          </div>
          <p className="mt-1.5 text-[10px] leading-relaxed text-[var(--muted-2)]">
            Uploaded: {uploadDoneCount} image{uploadDoneCount === 1 ? "" : "s"}
            {flaggedCount > 0 ? ` · ${flaggedCount} flagged for review` : ""}
            {approvedCount - uploadDoneCount > 0
              ? ` · ${Math.max(0, uploadableCount)} approved waiting`
              : ""}
          </p>
        </div>
      </div>

      {/* Live preview + review */}
      <div>
        <div className="flex flex-wrap items-end justify-between gap-2">
          <div>
            <p className="text-[9px] font-semibold uppercase tracking-[0.16em] text-[var(--muted-2)]">
              Live image preview — compare original and generated
            </p>
            <p className="mt-0.5 text-[10px] leading-relaxed text-[var(--muted)]">
              Each product appears here immediately after it finishes. Check fabric type, colour,
              weave, border, pallu, motifs, zari and overall design identity before approving.
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-1.5">
            <Select
              value={filter}
              onChange={(event) => {
                setFilter(event.target.value as PreviewFilter);
                setLimit(PAGE_SIZE);
              }}
              className="h-8 w-[150px] text-[11px]"
              aria-label="Filter products"
            >
              <option value="all">All products</option>
              <option value="pending">Pending review</option>
              <option value="approved">Approved</option>
              <option value="rejected">Rejected</option>
              <option value="processing">Processing</option>
            </Select>
            <input
              value={query}
              onChange={(event) => {
                setQuery(event.target.value);
                setLimit(PAGE_SIZE);
              }}
              placeholder="Barcode or name"
              className="h-8 w-[150px] rounded-full border border-[var(--border)] bg-[var(--surface)] px-3 text-[11px] text-[var(--ink)] outline-none placeholder:text-[var(--muted-2)] focus:border-[var(--accent)]"
              aria-label="Search products"
            />
          </div>
        </div>

        {visibleItems.length === 0 ? (
          <p className="mt-2 rounded-xl border border-dashed border-[var(--border)] px-4 py-5 text-center text-[11px] text-[var(--muted-2)]">
            {previewItems.length === 0 && !query && filter === "all"
              ? "No generated images yet. Products appear here as soon as each one completes."
              : "No products match this filter."}
          </p>
        ) : (
          <div className="mt-2 grid gap-3 xl:grid-cols-2">
            {visibleItems.map((item) => {
              const version = activeVersion(item);
              const imageUrl = generatedImageUrl(item);
              const originalUrl = item.productImages[0];
              const versions = itemVersions(item);
              const generation = generationState(item);
              const approval = approvalState(item);
              const fidelity = version?.fidelityCheck ?? item.fidelityCheck;
              const fidelityFailed = fidelity?.checked === true && fidelity.passed === false;
              const isProcessing = item.status === "processing";
              const canApprove =
                item.status === "completed" && Boolean(version) && !fidelityFailed && !busy;
              const canReject = item.status === "completed" && Boolean(version) && !busy;
              const canRegenerate =
                !busy &&
                !isProcessing &&
                item.reviewStatus !== "approved" &&
                !item.regenerateRequested &&
                (item.status === "completed" || item.status === "failed" || Boolean(version));
              const historyOpen = expanded[item.id] === true;
              const rejection = rejectionReasonLabel(item.rejectionReason);
              const uploaded = item.uploadState === "uploaded";
              return (
                <div
                  key={item.id}
                  className="rounded-2xl border border-[var(--border)] bg-[var(--surface)] p-3"
                >
                  <div className="flex flex-wrap items-start justify-between gap-2">
                    <div className="min-w-0">
                      <p className="font-mono text-[11px] font-semibold text-[var(--ink)]">
                        BARCODE: {item.barcode?.trim() || "—"}
                      </p>
                      <p className="mt-0.5 truncate text-[11px] text-[var(--muted)]">
                        {item.index + 1}. {item.label}
                        {item.sourceFolder ? ` · ${item.sourceFolder}` : ""}
                      </p>
                      <p className="mt-0.5 text-[10px] text-[var(--muted-2)]">
                        Category: {categoryLabel(item)}
                      </p>
                    </div>
                    <div className="flex flex-wrap items-center gap-1">
                      <Badge variant={generation.tone}>{generation.label}</Badge>
                      <Badge variant={approval.tone}>{approval.label}</Badge>
                      {uploaded ? <Badge variant="accent">Uploaded</Badge> : null}
                      {item.uploadFlagged ? <Badge variant="warning">Upload flagged</Badge> : null}
                      {version?.quarantined ? <Badge variant="warning">Quarantined</Badge> : null}
                    </div>
                  </div>

                  <div className="mt-2 grid grid-cols-2 gap-2">
                    <div>
                      <p className="mb-1 text-[9px] font-semibold uppercase tracking-[0.14em] text-[var(--muted-2)]">
                        Original image
                      </p>
                      <div className="overflow-hidden rounded-xl border border-[var(--border)] bg-[var(--surface-2)]">
                        {originalUrl ? (
                          <a href={originalUrl} target="_blank" rel="noreferrer">
                            <img
                              src={originalUrl}
                              alt={`Original product ${item.barcode ?? item.label}`}
                              className="h-48 w-full object-contain sm:h-56"
                            />
                          </a>
                        ) : (
                          <div className="flex h-48 items-center justify-center text-[10px] text-[var(--muted-2)] sm:h-56">
                            Original image unavailable
                          </div>
                        )}
                      </div>
                    </div>
                    <div>
                      <p className="mb-1 text-[9px] font-semibold uppercase tracking-[0.14em] text-[var(--muted-2)]">
                        Generated image
                      </p>
                      <div className="overflow-hidden rounded-xl border border-[var(--border)] bg-[var(--surface-2)]">
                        {imageUrl ? (
                          <a href={imageUrl} target="_blank" rel="noreferrer">
                            <img
                              src={imageUrl}
                              alt={`Generated catalog image ${item.barcode ?? item.label}`}
                              className="h-48 w-full object-contain sm:h-56"
                            />
                          </a>
                        ) : isProcessing ? (
                          <div className="flex h-48 flex-col items-center justify-center gap-1.5 text-[10px] text-[var(--accent-strong)] sm:h-56">
                            <Spinner className="h-4 w-4 text-[var(--accent)]" />
                            {item.stage ? `${item.stage}…` : "Generating…"}
                          </div>
                        ) : (
                          <div className="flex h-48 items-center justify-center text-[10px] text-[var(--muted-2)] sm:h-56">
                            {item.status === "failed"
                              ? item.error ?? "Generation failed"
                              : "No generated image yet"}
                          </div>
                        )}
                      </div>
                    </div>
                  </div>

                  {fidelityFailed ? (
                    <div className="mt-2 flex items-start gap-1.5 rounded-xl bg-amber-500/10 px-2.5 py-2 text-[10px] leading-relaxed text-amber-800 dark:text-amber-200">
                      <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0" />
                      <span>
                        <span className="font-semibold">Fabric/saree validation failed.</span>{" "}
                        {(fidelity?.issues ?? []).join(" ") || fidelity?.note}
                        {fidelity?.note && (fidelity?.issues ?? []).length > 0 ? ` ${fidelity.note}` : ""}{" "}
                        Regenerate before approving.
                      </span>
                    </div>
                  ) : null}
                  {version?.quarantined ? (
                    <p className="mt-2 rounded-xl bg-amber-500/10 px-2.5 py-2 text-[10px] leading-relaxed text-amber-800 dark:text-amber-200">
                      {version.quarantineReason ??
                        "This result finished during an immediate pause and is kept for your review."}
                    </p>
                  ) : null}
                  {item.regenerateRequested ? (
                    <p className="mt-2 flex items-center gap-1.5 rounded-xl bg-[var(--accent-soft)] px-2.5 py-2 text-[10px] leading-relaxed text-[var(--accent-strong)]">
                      <Spinner className="h-3 w-3" />
                      Regeneration requested. The previous image stays until the replacement is ready.
                    </p>
                  ) : null}
                  {item.lastRegenerationError ? (
                    <p className="mt-2 rounded-xl bg-[var(--danger)]/10 px-2.5 py-2 text-[10px] leading-relaxed text-[var(--danger)]">
                      Last regeneration failed: {item.lastRegenerationError}. The previous image was
                      preserved.
                    </p>
                  ) : null}
                  {item.reviewStatus === "rejected" ? (
                    <p className="mt-2 rounded-xl bg-[var(--danger)]/10 px-2.5 py-2 text-[10px] leading-relaxed text-[var(--danger)]">
                      Rejected{rejection ? `: ${rejection}` : ""}
                      {item.rejectionNote ? ` — ${item.rejectionNote}` : ""}. Excluded from approved
                      exports and Cloudflare uploads.
                    </p>
                  ) : null}
                  {item.uploadFlagged ? (
                    <div className="mt-2 flex flex-wrap items-center justify-between gap-2 rounded-xl bg-amber-500/10 px-2.5 py-2 text-[10px] leading-relaxed text-amber-800 dark:text-amber-200">
                      <span className="flex items-start gap-1.5">
                        <CloudOff className="mt-0.5 h-3.5 w-3.5 shrink-0" />
                        {item.uploadFlagReason ??
                          "This image was flagged after upload. The Cloudflare R2 file was not deleted automatically."}
                      </span>
                      {uploaded ? (
                        <Button
                          size="sm"
                          variant="outline"
                          className="h-7 gap-1 px-2 text-[10px]"
                          onClick={() => void onReview(job.id, { action: "remove_upload", itemId: item.id })}
                          disabled={busy}
                        >
                          <Trash2 className="h-3 w-3" />
                          Remove from Cloudflare R2
                        </Button>
                      ) : null}
                    </div>
                  ) : null}
                  {uploaded && !item.uploadFlagged ? (
                    <p className="mt-2 text-[10px] leading-relaxed text-emerald-700 dark:text-emerald-300">
                      Uploaded to Cloudflare R2{item.uploadedKey ? ` · ${item.uploadedKey}` : ""}
                      {item.uploadedUrl ? (
                        <>
                          {" · "}
                          <a
                            href={item.uploadedUrl}
                            target="_blank"
                            rel="noreferrer"
                            className="underline underline-offset-2"
                          >
                            Open file
                          </a>
                        </>
                      ) : null}
                    </p>
                  ) : null}
                  {item.reviewStatus === "approved" && !uploaded && item.uploadState !== "removed" ? (
                    <p className="mt-2 text-[10px] leading-relaxed text-[var(--muted)]">
                      Approved — eligible for approved export and Cloudflare R2 upload.
                    </p>
                  ) : null}
                  {item.uploadState === "removed" ? (
                    <p className="mt-2 text-[10px] leading-relaxed text-[var(--muted)]">
                      The Cloudflare R2 copy was removed. The generated image is still available here.
                    </p>
                  ) : null}

                  <div className="mt-2.5 flex flex-wrap items-center gap-1.5">
                    <Button
                      size="sm"
                      className="h-8 gap-1.5 bg-emerald-600 px-3 text-[11px] text-white hover:bg-emerald-700"
                      onClick={() =>
                        version
                          ? void onReview(job.id, {
                              action: "approve",
                              itemId: item.id,
                              versionId: version.id,
                            })
                          : undefined
                      }
                      disabled={!canApprove || item.reviewStatus === "approved"}
                      title={
                        fidelityFailed
                          ? "Fabric/saree validation failed. Regenerate before approving."
                          : undefined
                      }
                    >
                      <CheckCircle2 className="h-3.5 w-3.5" />
                      APPROVE
                    </Button>
                    <Button
                      size="sm"
                      variant="destructive"
                      className="h-8 gap-1.5 px-3 text-[11px]"
                      onClick={() => openReject(item)}
                      disabled={!canReject}
                    >
                      <XCircle className="h-3.5 w-3.5" />
                      REJECT
                    </Button>
                    <Button
                      size="sm"
                      variant="outline"
                      className="h-8 gap-1.5 px-3 text-[11px]"
                      onClick={() => void onReview(job.id, { action: "regenerate", itemId: item.id })}
                      disabled={!canRegenerate}
                      title={
                        item.reviewStatus === "approved"
                          ? "Reject the approved image first so it is never overwritten."
                          : undefined
                      }
                    >
                      {item.regenerateRequested ? (
                        <Spinner className="h-3.5 w-3.5" />
                      ) : (
                        <RotateCcw className="h-3.5 w-3.5" />
                      )}
                      REGENERATE
                    </Button>
                    {versions.length > 1 ? (
                      <button
                        type="button"
                        onClick={() => toggleHistory(item.id)}
                        className="ml-auto flex items-center gap-1 text-[10px] font-medium text-[var(--muted)] underline underline-offset-2 hover:text-[var(--ink)]"
                      >
                        <History className="h-3 w-3" />
                        Version history ({versions.length})
                        {historyOpen ? (
                          <ChevronUp className="h-3 w-3" />
                        ) : (
                          <ChevronDown className="h-3 w-3" />
                        )}
                      </button>
                    ) : null}
                  </div>

                  {versions.length > 1 && historyOpen ? (
                    <div className="mt-2 space-y-1.5 rounded-xl border border-[var(--border)] bg-[var(--surface-2)]/60 p-2">
                      {versions
                        .slice()
                        .reverse()
                        .map((entry) => (
                          <div
                            key={entry.id}
                            className="flex items-center gap-2 rounded-lg border border-[var(--border)] bg-[var(--surface)] p-1.5"
                          >
                            {entry.imageUrls[0] ? (
                              <a href={entry.imageUrls[0]} target="_blank" rel="noreferrer">
                                <img
                                  src={entry.imageUrls[0]}
                                  alt={`Version ${entry.version}`}
                                  className="h-10 w-10 rounded-md object-cover"
                                />
                              </a>
                            ) : (
                              <div className="flex h-10 w-10 items-center justify-center rounded-md bg-[var(--surface-2)] text-[9px] text-[var(--muted-2)]">
                                —
                              </div>
                            )}
                            <div className="min-w-0 flex-1">
                              <p className="text-[10px] font-medium text-[var(--ink)]">
                                v{entry.version} · {entry.source === "regenerate" ? "Regenerated" : "Initial"}
                                {entry.id === version?.id ? " · current" : ""}
                                {entry.id === item.approvedVersionId ? " · approved" : ""}
                                {entry.quarantined ? " · quarantined" : ""}
                              </p>
                              <p className="text-[9px] text-[var(--muted-2)]">
                                {new Date(entry.createdAt).toLocaleString()}
                                {entry.reason ? ` · ${entry.reason}` : ""}
                                {entry.fidelityCheck?.checked
                                  ? ` · fidelity ${entry.fidelityCheck.passed ? "passed" : "failed"}`
                                  : ""}
                              </p>
                            </div>
                            {entry.status === "completed" &&
                            entry.id !== version?.id &&
                            entry.id !== item.approvedVersionId &&
                            item.status === "completed" &&
                            !(entry.fidelityCheck?.checked === true && entry.fidelityCheck.passed === false) &&
                            !busy ? (
                              <Button
                                size="sm"
                                variant="outline"
                                className="h-7 px-2 text-[10px]"
                                onClick={() =>
                                  void onReview(job.id, {
                                    action: "approve",
                                    itemId: item.id,
                                    versionId: entry.id,
                                  })
                                }
                              >
                                Approve v{entry.version}
                              </Button>
                            ) : null}
                          </div>
                        ))}
                    </div>
                  ) : null}
                </div>
              );
            })}
          </div>
        )}
        {previewItems.length > visibleItems.length ? (
          <div className="mt-2 flex justify-center">
            <Button
              size="sm"
              variant="outline"
              className="h-8 px-3 text-[11px]"
              onClick={() => setLimit((value) => value + PAGE_SIZE)}
            >
              <RefreshCw className="h-3.5 w-3.5" />
              Show {Math.min(PAGE_SIZE, previewItems.length - visibleItems.length)} more of{" "}
              {previewItems.length}
            </Button>
          </div>
        ) : null}
      </div>

      {/* Reject dialog */}
      <Dialog
        open={rejectTarget !== null}
        onClose={() => setRejectTarget(null)}
        title="Reject generated image"
        description={
          rejectTarget
            ? `BARCODE: ${rejectTarget.barcode?.trim() || "—"} · ${rejectTarget.label}. The rejected image is excluded from approved exports and automatic Cloudflare uploads. The original uploaded image is preserved.`
            : undefined
        }
        size="sm"
        footer={
          <>
            <Button size="sm" variant="outline" onClick={() => setRejectTarget(null)}>
              Keep image
            </Button>
            <Button size="sm" variant="destructive" onClick={confirmReject}>
              <XCircle className="h-3.5 w-3.5" />
              Reject image
            </Button>
          </>
        }
      >
        <div className="space-y-3">
          <label className="block">
            <span className="mb-1 block text-[10px] font-semibold uppercase tracking-[0.12em] text-[var(--muted-2)]">
              Rejection reason (optional)
            </span>
            <Select
              value={rejectReason}
              onChange={(event) => {
                const value = event.target.value;
                if (isRejectionReasonId(value)) setRejectReason(value);
              }}
              className="text-[12px]"
            >
              {REJECTION_REASONS.map((reason) => (
                <option key={reason.id} value={reason.id}>
                  {reason.label}
                </option>
              ))}
            </Select>
          </label>
          <label className="block">
            <span className="mb-1 block text-[10px] font-semibold uppercase tracking-[0.12em] text-[var(--muted-2)]">
              Note (optional)
            </span>
            <Textarea
              value={rejectNote}
              onChange={(event) => setRejectNote(event.target.value)}
              rows={3}
              maxLength={500}
              placeholder="e.g. Saree border colour changed from gold to silver zari"
            />
          </label>
          <p className="text-[10px] leading-relaxed text-[var(--muted-2)]">
            You can regenerate a rejected product any time. The previous generated image is kept in
            version history until a replacement is ready.
          </p>
        </div>
      </Dialog>

      {/* Cancel batch confirmation */}
      <Dialog
        open={cancelOpen}
        onClose={() => setCancelOpen(false)}
        title="Cancel this batch permanently?"
        description="Cancelling stops all future processing. This is different from Stop, which keeps the batch resumable."
        size="sm"
        footer={
          <>
            <Button size="sm" variant="outline" onClick={() => setCancelOpen(false)}>
              Keep batch
            </Button>
            <Button size="sm" variant="destructive" onClick={confirmCancel}>
              <Trash2 className="h-3.5 w-3.5" />
              Cancel batch permanently
            </Button>
          </>
        }
      >
        <div className="space-y-3">
          <div className="flex items-start gap-2 rounded-xl bg-[var(--danger)]/10 px-3 py-2.5 text-[11px] leading-relaxed text-[var(--danger)]">
            <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" />
            <span>
              Cancelling cannot be undone and the batch cannot be resumed. Already completed images
              are preserved unless you tick the option below. Original uploaded images are always
              preserved.
            </span>
          </div>
          <label className="flex items-start gap-2 rounded-xl border border-[var(--border)] px-3 py-2.5 text-[11px] leading-relaxed text-[var(--ink)]">
            <input
              type="checkbox"
              checked={deleteCompleted}
              onChange={(event) => setDeleteCompleted(event.target.checked)}
              className="mt-0.5"
            />
            <span>
              Also delete already generated images from this batch
              <span className="mt-0.5 block text-[10px] text-[var(--muted-2)]">
                Only AI-generated outputs are deleted. Original uploaded source images are never
                deleted. Copies already uploaded to Cloudflare R2 are flagged for review, not deleted
                silently.
              </span>
            </span>
          </label>
          {pausePending || running ? (
            <p className="text-[10px] leading-relaxed text-[var(--muted-2)]">
              A product is currently being generated. Cancelling stops new requests immediately; a
              request already in flight finishes safely and its result is kept unless you tick the
              delete option.
            </p>
          ) : null}
        </div>
      </Dialog>
    </div>
  );
}
