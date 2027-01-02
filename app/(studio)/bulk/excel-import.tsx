"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import {
  AlertCircle,
  Ban,
  Check,
  Clock,
  Download,
  FileSpreadsheet,
  FileText,
  GitCompare,
  Pause,
  Play,
  RefreshCw,
  RotateCcw,
  Trash2,
  Upload,
  X,
} from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button, buttonVariants } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Dialog } from "@/components/ui/dialog";
import { Field, Input, Select } from "@/components/ui/input";
import { Spinner } from "@/components/ui/spinner";
import type { BarcodeValidationRow, BarcodeValidationSummary } from "@/lib/barcode-catalog";
import { isBulkJobActive } from "@/lib/bulk";
import {
  CATALOG_PROCESSING_MODE_OPTIONS,
  ERP_MATCH_BADGE_VARIANT,
  ERP_MATCH_STATUS_LABELS,
  EXCEL_PRESENTATION_OPTIONS,
} from "@/lib/catalog-automation";
import { activeVersion } from "@/lib/catalog-review";
import { MODEL_LIBRARY } from "@/lib/models";
import { ASPECT_OPTIONS, BACKGROUNDS, QUALITY_OPTIONS, SUBJECTS } from "@/lib/options";
import { estimateGenerationCost, formatInr, formatUsd, imageModelLabel } from "@/lib/pricing";
import { findSubject } from "@/lib/prompt-builder";
import type {
  AiProvider,
  AppSettings,
  BulkItem,
  BulkJobRecord,
  CatalogPresentation,
  CatalogProcessingMode,
  CustomModelRecord,
  ModelProfile,
  TemplateRecord,
} from "@/lib/types";
import { cn } from "@/lib/utils";
import { AiProviderPicker, type ConnectionState } from "./ai-provider-picker";

type BadgeTone = "default" | "accent" | "success" | "warning" | "danger";

type ColumnOption = {
  index: number;
  label: string;
  header: string;
  samples: string[];
  isBarcodeHeader: boolean;
};

type SheetInfo = {
  name: string;
  headerRowIndex: number;
  columns: ColumnOption[];
  suggestedColumnIndex: number;
  dataRowCount: number;
};

type ParseResponse = {
  fileName: string;
  sheets: SheetInfo[];
  suggestedSheetName: string;
  suggestedColumnIndex: number;
};

type ValidateResponse = {
  fileName: string;
  sheetName: string;
  columnIndex: number;
  columnLabel: string;
  headerRowIndex: number;
  extraction: {
    totalExcelRows: number;
    emptyRows: number;
    uniqueBarcodes: number;
    duplicateRowCount: number;
    duplicateBarcodeCount: number;
    duplicates: { barcode: string; count: number; rowNumbers: number[] }[];
  };
  rows: BarcodeValidationRow[];
  summary: BarcodeValidationSummary;
  r2Configured: boolean;
  erp: {
    configured: boolean;
    available: boolean;
    printDescriptionField: string | null;
    message?: string;
  };
  allowMissingErpFallback: boolean;
};

type ExcelBatchSummaryLike = {
  batchId: string;
  name: string;
  status: BulkJobRecord["status"];
  jobCount: number;
  totalItems: number;
  queuedItems: number;
  processingItems: number;
  completedItems: number;
  analyzedItems: number;
  failedItems: number;
  skippedItems: number;
  needsReviewItems: number;
  approvedItems: number;
  rejectedItems: number;
  costUsd: number;
  costInr: number;
  estimatedCostUsd: number;
  maxBudgetUsd: number;
  createdAt: string;
  updatedAt: string;
  fileName?: string;
  presentation?: string;
  processingMode?: string;
  imagesPerBarcode?: number;
  error?: string;
};

type BatchResponse = {
  batchId: string;
  summary: ExcelBatchSummaryLike;
  jobs: BulkJobRecord[];
  items: { jobId: string; serial: number; item: BulkItem }[];
};

type ErpStatusLike = {
  configured: boolean;
  available: boolean;
  printDescriptionField: string | null;
  message?: string;
};

type ReviewAction = "approve" | "reject" | "regenerate" | "retry";

const MAX_EXCEL_MB = 20;

const ROW_ACTION_CLASS =
  "inline-flex h-7 items-center gap-1 rounded-lg border border-[var(--border)] px-2 text-[10px] text-[var(--muted)] transition hover:border-[var(--border-strong)] hover:text-[var(--ink)] disabled:opacity-40";

const R2_STATUS_LABELS: Record<BarcodeValidationRow["r2Status"], string> = {
  found: "Images found",
  not_found: "Images not found",
  invalid_barcode: "Unsupported barcode",
  r2_unavailable: "R2 unavailable",
};

const R2_STATUS_VARIANT: Record<BarcodeValidationRow["r2Status"], BadgeTone> = {
  found: "success",
  not_found: "danger",
  invalid_barcode: "warning",
  r2_unavailable: "warning",
};

const EXISTING_STATUS_LABELS: Record<BarcodeValidationRow["existingStatus"], string> = {
  not_generated: "Not generated",
  in_progress: "In progress",
  pending: "Pending",
  analyzed: "Analyzed",
  generated: "Previously generated",
  failed: "Failed earlier",
  needs_review: "Needs review",
};

const EXISTING_STATUS_VARIANT: Record<BarcodeValidationRow["existingStatus"], BadgeTone> = {
  not_generated: "default",
  in_progress: "accent",
  pending: "default",
  analyzed: "accent",
  generated: "success",
  failed: "danger",
  needs_review: "warning",
};

const ITEM_STATUS_LABELS: Record<BulkItem["status"], string> = {
  queued: "Queued",
  processing: "Processing",
  analyzed: "Analyzed",
  completed: "Completed",
  failed: "Failed",
  skipped: "Skipped",
  needs_review: "Needs Review",
};

const ITEM_STATUS_VARIANT: Record<BulkItem["status"], BadgeTone> = {
  queued: "default",
  processing: "accent",
  analyzed: "accent",
  completed: "success",
  failed: "danger",
  skipped: "default",
  needs_review: "warning",
};

const JOB_STATUS_VARIANT: Record<BulkJobRecord["status"], BadgeTone> = {
  queued: "default",
  processing: "accent",
  pause_requested: "warning",
  paused: "warning",
  resuming: "accent",
  cancelling: "warning",
  cancelled: "default",
  completed: "success",
  completed_with_errors: "warning",
  failed: "danger",
};

const BATCH_STATUS_LABELS: Record<BulkJobRecord["status"], string> = {
  queued: "Queued",
  processing: "Processing",
  pause_requested: "Pausing",
  paused: "Paused",
  resuming: "Resuming",
  cancelling: "Cancelling",
  cancelled: "Cancelled",
  completed: "Completed",
  completed_with_errors: "Completed with errors",
  failed: "Failed",
};

function newRequestId(): string {
  try {
    return crypto.randomUUID();
  } catch {
    return `excel-${Date.now()}-${Math.random().toString(36).slice(2)}`;
  }
}

function itemGeneratedUrl(item: BulkItem): string {
  const version = activeVersion(item);
  return version?.imageUrls?.[0] ?? item.generatedImageUrl ?? "";
}

function itemQualityScore(item: BulkItem): string {
  const version = activeVersion(item);
  const check = version?.fidelityCheck ?? item.fidelityCheck;
  if (!check) return "—";
  if (typeof check.score === "number") return `${Math.round(check.score * 100)}%`;
  if (!check.checked) return "—";
  return check.passed ? "Passed" : "Failed";
}

function itemTemplateName(item: BulkItem): string {
  return activeVersion(item)?.templateName ?? item.selectedTemplateName ?? "—";
}

function itemDescription(item: BulkItem): string {
  return item.erp?.printDescription ?? item.manualDescription ?? "";
}

export function ExcelBarcodeImport({
  templates,
  settings,
  customModels,
  provider,
  onSelectProvider,
  onRetryConnection,
  serverImageModel,
  serverGeminiModel,
  connectionState,
  connectionMessage,
  queueReady,
  erpStatus,
  onJobsUpdated,
}: {
  templates: TemplateRecord[];
  settings: AppSettings;
  customModels: CustomModelRecord[];
  provider: AiProvider;
  onSelectProvider: (provider: AiProvider) => void;
  onRetryConnection: () => void;
  serverImageModel: string;
  serverGeminiModel: string;
  connectionState: ConnectionState;
  connectionMessage: string;
  queueReady: boolean;
  erpStatus: ErpStatusLike | null;
  onJobsUpdated: (jobs: BulkJobRecord[]) => void;
}) {
  const fileInputRef = useRef<HTMLInputElement>(null);

  // Upload + validation state.
  const [file, setFile] = useState<File | null>(null);
  const [parsing, setParsing] = useState(false);
  const [validating, setValidating] = useState(false);
  const [dragActive, setDragActive] = useState(false);
  const [uploadError, setUploadError] = useState("");
  const [parsed, setParsed] = useState<ParseResponse | null>(null);
  const [sheetName, setSheetName] = useState("");
  const [columnIndex, setColumnIndex] = useState(0);
  const [validation, setValidation] = useState<ValidateResponse | null>(null);
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [removed, setRemoved] = useState<Set<string>>(new Set());

  // Generation configuration state.
  const [jobName, setJobName] = useState("Excel barcode catalog");
  const [presentation, setPresentation] = useState<CatalogPresentation>("auto");
  const [promptTemplateId, setPromptTemplateId] = useState("");
  const [subjectId, setSubjectId] = useState("");
  const [backgroundId, setBackgroundId] = useState("");
  const [quality, setQuality] = useState<"low" | "medium" | "high">("medium");
  const [aspect, setAspect] = useState<"portrait" | "square" | "landscape">("portrait");
  const [imagesPerBarcode, setImagesPerBarcode] = useState(1);
  const [maxBudgetUsd, setMaxBudgetUsd] = useState("5");
  const [skipGenerated, setSkipGenerated] = useState(true);
  const [allowMissingFallback, setAllowMissingFallback] = useState(false);
  const [processingMode, setProcessingMode] = useState<CatalogProcessingMode>("analyze_only");
  const [confirmPaid, setConfirmPaid] = useState(false);
  const [creating, setCreating] = useState(false);
  const [actionError, setActionError] = useState("");
  const [notice, setNotice] = useState("");

  // Batch dashboard state.
  const [batchId, setBatchId] = useState<string | null>(null);
  const [batch, setBatch] = useState<BatchResponse | null>(null);
  const [batchError, setBatchError] = useState("");
  const [batchBusy, setBatchBusy] = useState(false);
  const [resultBusy, setResultBusy] = useState<string | null>(null);
  const [reloadToken, setReloadToken] = useState(0);
  const [resultSelection, setResultSelection] = useState<Set<string>>(new Set());
  const [compareTarget, setCompareTarget] = useState<{ jobId: string; item: BulkItem } | null>(null);
  const [promptTarget, setPromptTarget] = useState<{ jobId: string; item: BulkItem } | null>(null);

  const activeSheet = useMemo(
    () => parsed?.sheets.find((sheet) => sheet.name === sheetName) ?? parsed?.sheets[0],
    [parsed, sheetName],
  );

  const selectedPromptTemplate = useMemo(
    () => templates.find((item) => item.id === promptTemplateId) ?? null,
    [templates, promptTemplateId],
  );
  const effectivePresentation: CatalogPresentation = selectedPromptTemplate
    ? "custom-template"
    : presentation;

  const customProfiles = useMemo<ModelProfile[]>(
    () =>
      customModels.map((item) => ({
        id: item.id,
        name: item.name,
        group: item.group as ModelProfile["group"],
        description: item.description,
        skinTone: "",
        hair: "",
        body: "",
        prompt: item.prompt,
        custom: true,
      })),
    [customModels],
  );

  const subject = subjectId ? findSubject(subjectId, customProfiles) : undefined;
  const activeModel = provider === "gemini" ? serverGeminiModel : serverImageModel;
  const qualityOption = QUALITY_OPTIONS.find((option) => option.id === quality) ?? QUALITY_OPTIONS[1];
  const aspectOption = ASPECT_OPTIONS.find((option) => option.id === aspect) ?? ASPECT_OPTIONS[0];
  const erpUnavailable = erpStatus ? !erpStatus.available : false;

  const rows = useMemo(
    () => (validation?.rows ?? []).filter((row) => !removed.has(row.barcode)),
    [validation, removed],
  );
  const selectedRows = useMemo(
    () => rows.filter((row) => row.ready && selected.has(row.barcode)),
    [rows, selected],
  );
  const unreadyRows = useMemo(() => rows.filter((row) => !row.ready), [rows]);

  const perImageUsd = useMemo(
    () =>
      estimateGenerationCost({
        model: activeModel,
        quality,
        size: aspectOption.size,
        promptChars: 2400,
        inputImageCount: 2,
        outputCount: imagesPerBarcode,
        usdToInr: settings.usdToInr,
      }).breakdown.totalUsd,
    [activeModel, quality, aspectOption.size, imagesPerBarcode, settings.usdToInr],
  );
  const totalEstimateUsd = perImageUsd * selectedRows.length;

  async function runValidation(
    target: File,
    sheet: string,
    column: number,
    fallback: boolean,
  ) {
    setValidating(true);
    setActionError("");
    setUploadError("");
    try {
      const form = new FormData();
      form.append("file", target);
      if (sheet) form.append("sheetName", sheet);
      form.append("columnIndex", String(column));
      if (fallback) form.append("allowMissingErpFallback", "true");
      const response = await fetch("/api/bulk/excel/validate", { method: "POST", body: form });
      const data = (await response.json()) as ValidateResponse & { error?: string };
      if (!response.ok) {
        setValidation(null);
        setSelected(new Set());
        setUploadError(data.error ?? "The barcode validation failed.");
        return;
      }
      setValidation(data);
      setSheetName(data.sheetName);
      setColumnIndex(data.columnIndex);
      setRemoved(new Set());
      setSelected(new Set(data.rows.filter((row) => row.ready).map((row) => row.barcode)));
    } catch {
      setUploadError("The server connection failed while validating the barcodes.");
    } finally {
      setValidating(false);
    }
  }

  async function acceptFile(next: File | null | undefined) {
    if (!next || parsing || validating) return;
    setUploadError("");
    setActionError("");
    setNotice("");
    if (!/\.(xlsx|xls|csv)$/i.test(next.name)) {
      setUploadError("Upload an .xlsx, .xls or .csv file. Supported barcode column headers: Barcode, Barcode No, Barcode Number, barcodeNo.");
      return;
    }
    if (next.size > MAX_EXCEL_MB * 1024 * 1024) {
      setUploadError(`The Excel file must be ${MAX_EXCEL_MB} MB or smaller.`);
      return;
    }
    setFile(next);
    setParsed(null);
    setValidation(null);
    setSelected(new Set());
    setRemoved(new Set());
    setParsing(true);
    try {
      const form = new FormData();
      form.append("file", next);
      const response = await fetch("/api/bulk/excel/parse", { method: "POST", body: form });
      const data = (await response.json()) as ParseResponse & { error?: string };
      if (!response.ok) {
        setFile(null);
        setUploadError(data.error ?? "The Excel file could not be read.");
        return;
      }
      setParsed(data);
      const firstSheet =
        data.sheets.find((sheet) => sheet.name === data.suggestedSheetName) ?? data.sheets[0];
      if (!firstSheet) {
        setUploadError("The workbook does not contain any readable sheet.");
        return;
      }
      const firstColumn =
        firstSheet.columns.find((column) => column.index === firstSheet.suggestedColumnIndex) ??
        firstSheet.columns.find((column) => column.index === data.suggestedColumnIndex) ??
        firstSheet.columns[0];
      const nextColumnIndex = firstColumn?.index ?? 0;
      setSheetName(firstSheet.name);
      setColumnIndex(nextColumnIndex);
      await runValidation(next, firstSheet.name, nextColumnIndex, allowMissingFallback);
    } catch {
      setFile(null);
      setUploadError("The server connection failed while reading the Excel file.");
    } finally {
      setParsing(false);
    }
  }

  function clearFile() {
    if (creating || parsing || validating) return;
    setFile(null);
    setParsed(null);
    setValidation(null);
    setSelected(new Set());
    setRemoved(new Set());
    setUploadError("");
    setActionError("");
  }

  function changeSheet(nextName: string) {
    if (!file || creating) return;
    const sheet = parsed?.sheets.find((entry) => entry.name === nextName);
    const nextColumn =
      sheet?.columns.find((column) => column.index === sheet.suggestedColumnIndex)?.index ??
      sheet?.columns[0]?.index ??
      0;
    setSheetName(nextName);
    setColumnIndex(nextColumn);
    void runValidation(file, nextName, nextColumn, allowMissingFallback);
  }

  function changeColumn(nextIndex: number) {
    if (!file || creating) return;
    setColumnIndex(nextIndex);
    void runValidation(file, sheetName, nextIndex, allowMissingFallback);
  }

  function toggleFallback(checked: boolean) {
    setAllowMissingFallback(checked);
    if (file && parsed && validation) {
      void runValidation(file, sheetName, columnIndex, checked);
    }
  }

  function selectAllRows() {
    setSelected(new Set(rows.filter((row) => row.ready).map((row) => row.barcode)));
  }

  function deselectAllRows() {
    setSelected(new Set());
  }

  function toggleRow(barcode: string) {
    setSelected((previous) => {
      const next = new Set(previous);
      if (next.has(barcode)) next.delete(barcode);
      else next.add(barcode);
      return next;
    });
  }

  function removeRow(barcode: string) {
    setRemoved((previous) => new Set(previous).add(barcode));
    setSelected((previous) => {
      const next = new Set(previous);
      next.delete(barcode);
      return next;
    });
  }

  function removeSelectedRows() {
    if (selected.size === 0) return;
    setRemoved((previous) => {
      const next = new Set(previous);
      selected.forEach((barcode) => next.add(barcode));
      return next;
    });
    setSelected(new Set());
  }

  async function startBatch() {
    if (creating || !validation || !file) return;
    setActionError("");
    setNotice("");
    if (!queueReady) {
      setActionError("Connect Redis first. Set REDIS_URL and start the worker with npm run worker.");
      return;
    }
    if (!validation.r2Configured) {
      setActionError("Cloudflare R2 is not configured on the server. Set the R2 credentials and public URL, then restart the app and worker.");
      return;
    }
    if (!validation.erp.available) {
      setActionError(
        validation.erp.message ??
          "The Woven Essence ERP database is unavailable. ERP-dependent processing is paused until the connection is restored.",
      );
      return;
    }
    if (selectedRows.length === 0) {
      setActionError("Select at least one validated barcode that is ready for generation.");
      return;
    }
    if (promptTemplateId && !selectedPromptTemplate) {
      setActionError("Select a prompt template from the template library.");
      return;
    }
    const budget = Number(maxBudgetUsd);
    if (processingMode === "analyze_generate" && (!Number.isFinite(budget) || budget <= 0)) {
      setActionError("Enter a maximum generation budget greater than 0.");
      return;
    }
    if (processingMode === "analyze_generate" && !confirmPaid) {
      setActionError("Confirm the estimated paid AI generation cost before starting.");
      return;
    }
    if (processingMode === "analyze_generate") {
      const estimatedTotal = perImageUsd * selectedRows.length;
      const confirmed = window.confirm(
        `Start paid catalog generation for ${selectedRows.length} barcode(s)?\n\nImages per barcode: ${imagesPerBarcode}\nPrompt: ${selectedPromptTemplate ? `${selectedPromptTemplate.name} (same template for every barcode)` : "Auto-generated per barcode from its ERP Print Description"}\nEstimated cost: ${formatUsd(estimatedTotal)}\nMaximum generation budget: ${formatUsd(budget)}\n${allowMissingFallback ? "AI-only fallback classification is enabled for barcodes with missing ERP data.\n" : ""}\nOnly the selected barcodes are processed. Original R2 images are never changed or deleted.`,
      );
      if (!confirmed) return;
    }
    setCreating(true);
    try {
      const response = await fetch("/api/bulk/excel/jobs", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          requestId: newRequestId(),
          provider,
          name: jobName.trim() || "Excel barcode catalog",
          barcodes: selectedRows.map((row) => row.barcode),
          excelImport: {
            fileName: validation.fileName,
            sheetName: validation.sheetName,
            columnLabel: validation.columnLabel,
            totalExcelRows: validation.extraction.totalExcelRows,
            uniqueBarcodes: validation.extraction.uniqueBarcodes,
            duplicateRowCount: validation.extraction.duplicateRowCount,
          },
          presentation: effectivePresentation,
          templateId: promptTemplateId || undefined,
          subjectId: subjectId || undefined,
          backgroundId: backgroundId || undefined,
          quality,
          aspectRatio: aspect,
          imagesPerBarcode,
          processingMode,
          skipGenerated,
          maxBudgetUsd: Number.isFinite(budget) ? budget : 0,
          allowMissingErpFallback: allowMissingFallback,
          confirmPaidGeneration: processingMode === "analyze_generate" ? true : false,
        }),
      });
      const data = (await response.json()) as {
        ok?: boolean;
        batchId?: string;
        jobs?: BulkJobRecord[];
        duplicate?: boolean;
        skippedBarcodes?: { barcode: string; reason?: string }[];
        estimatedCostUsd?: number;
        error?: string;
      };
      if (!response.ok || !data.batchId || !data.jobs) {
        setActionError(data.error ?? "The Excel barcode batch could not be created.");
        return;
      }
      onJobsUpdated(data.jobs);
      setBatchId(data.batchId);
      setBatch(null);
      setBatchError("");
      setResultSelection(new Set());
      setCompareTarget(null);
      setPromptTarget(null);
      const skipped = data.skippedBarcodes?.length ?? 0;
      setNotice(
        data.duplicate
          ? "This exact Excel batch was already queued. Showing the existing batch below."
          : `Queued ${selectedRows.length} barcode${selectedRows.length === 1 ? "" : "s"} in ${data.jobs.length} child job${data.jobs.length === 1 ? "" : "s"} (up to 25 barcodes per job).${
              skipped > 0 ? ` ${skipped} previously generated barcode${skipped === 1 ? "" : "s"} skipped.` : ""
            } You can close this page; the worker keeps running.`,
      );
    } catch {
      setActionError(
        "The server connection failed. Check the server log before you try again, so you do not pay twice.",
      );
    } finally {
      setCreating(false);
    }
  }

  // Poll the batch dashboard. Large batches run in bounded child jobs.
  const batchActive = batchId
    ? batch
      ? isBulkJobActive(batch.summary.status) ||
        batch.items.some(({ item }) => item.status === "processing" || Boolean(item.regenerateRequested))
      : true
    : false;
  useEffect(() => {
    if (!batchId) return;
    let cancelled = false;
    let timer: ReturnType<typeof setInterval> | undefined;
    async function load() {
      try {
        const response = await fetch(`/api/bulk/excel/batch/${batchId}`, { cache: "no-store" });
        const data = (await response.json()) as BatchResponse & { error?: string };
        if (cancelled) return;
        if (!response.ok) {
          setBatchError(data.error ?? "The batch status could not be loaded.");
          return;
        }
        setBatch(data);
        setBatchError("");
      } catch {
        if (!cancelled) {
          setBatchError("The batch status could not be loaded. Check the server connection.");
        }
      }
    }
    void load();
    if (batchActive) {
      timer = setInterval(() => {
        void load();
      }, 4000);
    }
    return () => {
      cancelled = true;
      if (timer) clearInterval(timer);
    };
  }, [batchId, batchActive, reloadToken]);

  async function handleBatchControl(action: "stop" | "resume" | "cancel") {
    if (!batchId || batchBusy) return;
    if (action === "cancel") {
      const confirmed = window.confirm(
        "Cancel this Excel batch? Products already generated are kept and can still be reviewed or exported.",
      );
      if (!confirmed) return;
    }
    setBatchBusy(true);
    setActionError("");
    setNotice("");
    try {
      const response = await fetch(`/api/bulk/excel/batch/${batchId}/control`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          action,
          ...(action === "stop" ? { mode: "after_current" } : {}),
          ...(action === "cancel" ? { confirm: true, deleteCompleted: false } : {}),
        }),
      });
      const data = (await response.json()) as {
        ok?: boolean;
        jobs?: BulkJobRecord[];
        message?: string;
        note?: string;
        error?: string;
      };
      if (!response.ok || !data.ok) {
        setActionError(data.error ?? "The batch control could not be applied.");
        return;
      }
      if (data.jobs?.length) onJobsUpdated(data.jobs);
      const text = [data.message, data.note].filter(Boolean).join(" ");
      setNotice(
        text ||
          (action === "stop"
            ? "Pause requested. The batch stops after the current product."
            : action === "resume"
              ? "Batch resumed."
              : "Batch cancelled."),
      );
      setReloadToken((value) => value + 1);
    } catch {
      setActionError("The server connection failed. Check the server log before you try again.");
    } finally {
      setBatchBusy(false);
    }
  }

  async function handleItemAction(jobId: string, item: BulkItem, action: ReviewAction) {
    if (resultBusy) return;
    const label = item.barcode ?? item.label;
    let note: string | undefined;
    if (action === "reject") {
      const input = window.prompt(`Reject ${label}? Optional note (leave empty to skip):`, "");
      if (input === null) return;
      note = input.trim() || undefined;
    }
    if (action === "regenerate" || action === "retry") {
      const confirmed = window.confirm(
        action === "regenerate"
          ? `Regenerate ${label}? This starts a new paid AI generation for this product.`
          : `Retry ${label}? This queues a fresh attempt for this product and may start paid AI generation.`,
      );
      if (!confirmed) return;
    }
    setResultBusy(item.id);
    setActionError("");
    setNotice("");
    try {
      const response = await fetch(`/api/bulk/${jobId}/review`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          action,
          itemId: item.id,
          ...(note ? { note } : {}),
        }),
      });
      const data = (await response.json()) as {
        job?: BulkJobRecord;
        message?: string;
        error?: string;
      };
      if (!response.ok) {
        setActionError(data.error ?? "The action could not be applied.");
        return;
      }
      if (data.job) onJobsUpdated([data.job]);
      setNotice(
        data.message ||
          (action === "approve"
            ? `${label} approved.`
            : action === "reject"
              ? `${label} rejected.`
              : action === "regenerate"
                ? `Regeneration queued for ${label}.`
                : `Retry queued for ${label}.`),
      );
      setReloadToken((value) => value + 1);
    } catch {
      setActionError("The server connection failed. Refresh before you try again.");
    } finally {
      setResultBusy(null);
    }
  }

  function toggleResultSelection(itemId: string) {
    setResultSelection((previous) => {
      const next = new Set(previous);
      if (next.has(itemId)) next.delete(itemId);
      else next.add(itemId);
      return next;
    });
  }

  const summaryCards: { label: string; value: number; tone: BadgeTone; hint?: string }[] = validation
    ? [
        { label: "Total Excel Rows", value: validation.summary.totalExcelRows, tone: "default" },
        { label: "Unique Barcodes", value: validation.summary.uniqueBarcodes, tone: "accent" },
        {
          label: "Duplicate Barcodes",
          value: validation.summary.duplicateBarcodeCount,
          tone: validation.summary.duplicateBarcodeCount > 0 ? "warning" : "default",
          hint:
            validation.summary.duplicateBarcodes > 0
              ? `${validation.summary.duplicateBarcodes} duplicate row${validation.summary.duplicateBarcodes === 1 ? "" : "s"} removed`
              : undefined,
        },
        { label: "Images Found", value: validation.summary.imagesFound, tone: "success" },
        {
          label: "Images Not Found",
          value: validation.summary.imagesNotFound,
          tone: validation.summary.imagesNotFound > 0 ? "danger" : "default",
        },
        { label: "ERP Records Found", value: validation.summary.erpRecordsFound, tone: "success" },
        {
          label: "ERP Records Missing",
          value: validation.summary.erpRecordsMissing,
          tone: validation.summary.erpRecordsMissing > 0 ? "danger" : "default",
        },
        { label: "Previously Generated Products", value: validation.summary.previouslyGenerated, tone: "default" },
        { label: "Ready for Generation", value: validation.summary.readyForGeneration, tone: "accent" },
      ]
    : [];

  const batchSummary = batch?.summary;
  const batchStatus = batchSummary?.status;
  const canPause = batchStatus === "processing" || batchStatus === "queued" || batchStatus === "resuming";
  const canResume = batchStatus === "paused" || batchStatus === "pause_requested";
  const canCancel = canPause || canResume;
  const batchFinished = batchSummary
    ? Math.min(
        batchSummary.totalItems,
        batchSummary.completedItems +
          batchSummary.analyzedItems +
          batchSummary.failedItems +
          batchSummary.skippedItems +
          batchSummary.needsReviewItems,
      )
    : 0;
  const batchPercent =
    batchSummary && batchSummary.totalItems > 0
      ? Math.round((batchFinished / batchSummary.totalItems) * 100)
      : 0;
  const batchItems = batch?.items ?? [];
  const resultsWithImage = batchItems.filter(({ item }) => Boolean(itemGeneratedUrl(item)));
  const selectedResultIds = resultsWithImage
    .filter(({ item }) => resultSelection.has(item.id))
    .map(({ item }) => item.id);

  return (
    <div className="space-y-5">
      {actionError ? (
        <div className="flex items-start gap-2 rounded-xl bg-[var(--danger)]/10 px-4 py-3 text-xs text-[var(--danger)]">
          <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" />
          {actionError}
        </div>
      ) : null}
      {notice ? (
        <div className="rounded-xl bg-emerald-500/10 px-4 py-3 text-xs text-emerald-700 dark:text-emerald-300">
          {notice}
        </div>
      ) : null}
      {erpUnavailable || (validation && !validation.erp.available) ? (
        <div className="flex items-start gap-2 rounded-xl bg-[var(--danger)]/10 px-4 py-3 text-xs leading-relaxed text-[var(--danger)]">
          <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" />
          <span>
            {validation?.erp.message ??
              erpStatus?.message ??
              "The Woven Essence ERP database is unavailable. ERP-dependent processing is paused until the connection is restored."}
          </span>
        </div>
      ) : null}

      {/* 1. Excel upload */}
      <Card className="min-w-0 overflow-hidden">
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[var(--border)] px-4 py-3">
          <div className="flex items-center gap-2">
            <span className="flex h-7 w-7 items-center justify-center rounded-lg bg-[var(--surface-2)] text-[var(--accent)]">
              <FileSpreadsheet className="h-3.5 w-3.5" />
            </span>
            <div>
              <p className="text-sm font-medium text-[var(--ink)]">Excel barcode upload</p>
              <p className="text-[10px] text-[var(--muted-2)]">
                Barcodes are matched against Cloudflare R2 images and the read-only Woven Essence ERP database. No folder name or image URL is needed.
              </p>
            </div>
          </div>
          <a
            href="/api/bulk/excel/sample"
            download
            className={cn(buttonVariants({ size: "sm", variant: "outline" }), "h-8 shrink-0 gap-1.5 px-2.5 text-[10px]")}
          >
            <Download className="h-3.5 w-3.5" />
            Download Sample Excel Template
          </a>
        </div>
        <div className="px-4 py-4">
          <input
            ref={fileInputRef}
            type="file"
            accept=".xlsx,.xls,.csv,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet,application/vnd.ms-excel,text/csv"
            className="hidden"
            onChange={(event) => {
              const next = event.target.files?.[0];
              event.currentTarget.value = "";
              void acceptFile(next);
            }}
          />
          <div
            role="button"
            tabIndex={0}
            aria-label="Upload Excel or CSV barcode file"
            onClick={() => {
              if (!parsing && !validating && !creating) fileInputRef.current?.click();
            }}
            onKeyDown={(event) => {
              if ((event.key === "Enter" || event.key === " ") && !parsing && !validating && !creating) {
                event.preventDefault();
                fileInputRef.current?.click();
              }
            }}
            onDragOver={(event) => {
              event.preventDefault();
              setDragActive(true);
            }}
            onDragLeave={() => setDragActive(false)}
            onDrop={(event) => {
              event.preventDefault();
              setDragActive(false);
              const dropped = event.dataTransfer.files?.[0];
              if (dropped) void acceptFile(dropped);
            }}
            className={cn(
              "flex cursor-pointer flex-col items-center justify-center gap-1.5 rounded-2xl border border-dashed py-8 text-center transition",
              dragActive
                ? "border-[var(--accent)] bg-[var(--accent-soft)]/40"
                : "border-[var(--border-strong)] bg-[var(--surface-2)]/40 hover:border-[var(--accent)] hover:bg-[var(--accent-soft)]/30",
              (parsing || validating || creating) && "cursor-wait opacity-70",
            )}
          >
            {parsing || validating ? (
              <Spinner className="h-5 w-5 text-[var(--accent)]" />
            ) : (
              <Upload className="h-5 w-5 text-[var(--accent)]" />
            )}
            <span className="text-xs font-medium text-[var(--ink)]">
              {parsing
                ? "Reading Excel file…"
                : validating
                  ? "Validating barcodes against R2 and ERP…"
                  : file
                    ? `Selected: ${file.name}`
                    : "Drag and drop your Excel file here, or click to browse"}
            </span>
            <span className="max-w-xl text-[10px] leading-relaxed text-[var(--muted-2)]">
              .xlsx, .xls or .csv · Required column: Barcode (aliases: Barcode No, Barcode Number, barcodeNo) · up to {MAX_EXCEL_MB} MB and 20,000 rows · whitespace is trimmed, barcodes are uppercased, duplicates are removed and leading zeros are preserved.
            </span>
            {file && !parsing && !validating ? (
              <span className="text-[10px] text-[var(--muted-2)]">
                Click or drop another file to replace it.
              </span>
            ) : null}
          </div>
          {uploadError ? (
            <p className="mt-2 flex items-start gap-1.5 text-[11px] text-[var(--danger)]">
              <AlertCircle className="mt-0.5 h-3.5 w-3.5 shrink-0" />
              {uploadError}
            </p>
          ) : null}
          {file && !parsing && !validating ? (
            <div className="mt-3 flex flex-wrap items-center gap-2 text-[10px] text-[var(--muted-2)]">
              <span>
                Current file: <span className="font-medium text-[var(--ink)]">{file.name}</span>
              </span>
              <Button
                size="sm"
                variant="outline"
                className="h-7 gap-1 px-2 text-[10px]"
                onClick={clearFile}
                disabled={creating}
              >
                <X className="h-3 w-3" />
                Remove file
              </Button>
            </div>
          ) : null}
        </div>
      </Card>

      {/* 2. Sheet + barcode column selection */}
      {parsed && parsed.sheets.length > 0 ? (
        <Card className="min-w-0 p-4">
          <div className="grid gap-3 sm:grid-cols-2">
            <Field label="Sheet">
              <Select
                value={sheetName}
                onChange={(event) => changeSheet(event.target.value)}
                disabled={validating || parsing || creating}
              >
                {parsed.sheets.map((sheet) => (
                  <option key={sheet.name} value={sheet.name}>
                    {sheet.name} · {sheet.dataRowCount} row{sheet.dataRowCount === 1 ? "" : "s"}
                  </option>
                ))}
              </Select>
            </Field>
            <Field
              label="Barcode column"
              hint="Pick the column that contains the barcode numbers. Barcode headers are detected automatically."
            >
              <Select
                value={String(columnIndex)}
                onChange={(event) => changeColumn(Number(event.target.value))}
                disabled={validating || parsing || creating}
              >
                {(activeSheet?.columns ?? []).map((column) => (
                  <option key={column.index} value={column.index}>
                    {column.label}
                    {column.isBarcodeHeader ? " (detected)" : ""}
                    {column.samples.length > 0 ? ` · e.g. ${column.samples.slice(0, 2).join(", ")}` : ""}
                  </option>
                ))}
              </Select>
            </Field>
          </div>
          {validating ? (
            <p className="mt-2 flex items-center gap-2 text-[10px] text-[var(--muted)]">
              <Spinner className="h-3 w-3 text-[var(--accent)]" />
              Validating {file?.name ?? "file"} against Cloudflare R2 and ERP…
            </p>
          ) : null}
        </Card>
      ) : null}

      {/* 3. Validation summary + preview table */}
      {validation ? (
        <>
          <div className="flex flex-wrap items-center justify-between gap-2 text-[10px] leading-relaxed text-[var(--muted)]">
            <p>
              <span className="font-medium text-[var(--ink)]">{validation.fileName}</span> · sheet{" "}
              <span className="font-medium text-[var(--ink)]">{validation.sheetName}</span> · column{" "}
              <span className="font-medium text-[var(--ink)]">{validation.columnLabel}</span> ·{" "}
              {validation.extraction.totalExcelRows} non-empty data row
              {validation.extraction.totalExcelRows === 1 ? "" : "s"}
              {validation.extraction.emptyRows > 0
                ? ` · ${validation.extraction.emptyRows} empty barcode row${validation.extraction.emptyRows === 1 ? "" : "s"} ignored`
                : ""}
            </p>
            <label className="flex items-start gap-2 rounded-lg border border-[var(--border)] bg-[var(--surface-2)]/40 px-2.5 py-1.5">
              <input
                type="checkbox"
                checked={allowMissingFallback}
                onChange={(event) => toggleFallback(event.target.checked)}
                disabled={validating || creating}
                className="mt-0.5 h-3.5 w-3.5 accent-[var(--accent)]"
              />
              <span className="max-w-md">
                <span className="block font-medium text-[var(--ink)]">
                  Allow AI-only classification when ERP data is missing
                </span>
                <span className="block text-[var(--muted-2)]">
                  Off by default. Conflicting ERP records always stay blocked for manual review.
                </span>
              </span>
            </label>
          </div>

          {!validation.r2Configured ? (
            <div className="flex items-start gap-2 rounded-xl bg-[var(--danger)]/10 px-4 py-3 text-xs text-[var(--danger)]">
              <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" />
              Cloudflare R2 is not configured on the server. Images cannot be fetched for these barcodes.
            </div>
          ) : null}

          <div className="grid gap-2 sm:grid-cols-3 lg:grid-cols-5">
            {summaryCards.map((card) => (
              <div
                key={card.label}
                className="rounded-2xl border border-[var(--border)] bg-[var(--surface)] px-3 py-2.5"
              >
                <p className="text-[9px] font-semibold uppercase tracking-[0.16em] text-[var(--muted-2)]">
                  {card.label}
                </p>
                <p
                  className={cn(
                    "font-display mt-0.5 text-xl",
                    card.tone === "danger"
                      ? "text-[var(--danger)]"
                      : card.tone === "success"
                        ? "text-emerald-600 dark:text-emerald-400"
                        : card.tone === "warning"
                          ? "text-amber-600 dark:text-amber-400"
                          : card.tone === "accent"
                            ? "text-[var(--accent-strong)]"
                            : "text-[var(--ink)]",
                  )}
                >
                  {card.value}
                </p>
                {card.hint ? (
                  <p className="mt-0.5 text-[9px] leading-snug text-[var(--muted-2)]">{card.hint}</p>
                ) : null}
              </div>
            ))}
          </div>

          {validation.extraction.duplicates.length > 0 ? (
            <p className="rounded-xl bg-[var(--surface-2)] px-3 py-2 text-[10px] leading-relaxed text-[var(--muted)]">
              <span className="font-medium text-[var(--ink)]">Duplicate barcodes removed:</span>{" "}
              {validation.extraction.duplicates
                .slice(0, 8)
                .map(
                  (duplicate) =>
                    `${duplicate.barcode} (rows ${duplicate.rowNumbers.join(", ")})`,
                )
                .join(" · ")}
              {validation.extraction.duplicates.length > 8
                ? ` · +${validation.extraction.duplicates.length - 8} more`
                : ""}
            </p>
          ) : null}

          {unreadyRows.length > 0 ? (
            <div className="flex items-start gap-2 rounded-xl bg-amber-500/10 px-4 py-3 text-xs leading-relaxed text-amber-700 dark:text-amber-300">
              <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" />
              <span>
                {unreadyRows.length} barcode{unreadyRows.length === 1 ? " is" : "s are"} not ready for
                generation because R2 images or a usable ERP Print Description are missing. They stay
                visible below with their status and cannot be selected until the issue is resolved.
              </span>
            </div>
          ) : null}

          <Card className="min-w-0 overflow-hidden">
            <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[var(--border)] px-4 py-3">
              <div>
                <p className="text-sm font-medium text-[var(--ink)]">Pre-generation validation</p>
                <p className="mt-0.5 text-[10px] text-[var(--muted-2)]">
                  {selectedRows.length} of {rows.length} barcode{rows.length === 1 ? "" : "s"} selected ·
                  only validated and selected barcodes are processed
                </p>
              </div>
              <div className="flex flex-wrap items-center gap-1.5">
                <Button
                  size="sm"
                  variant="outline"
                  className="h-7 px-2.5 text-[10px]"
                  onClick={selectAllRows}
                  disabled={validating || creating || rows.every((row) => !row.ready)}
                >
                  Select All
                </Button>
                <Button
                  size="sm"
                  variant="outline"
                  className="h-7 px-2.5 text-[10px]"
                  onClick={deselectAllRows}
                  disabled={validating || creating || selected.size === 0}
                >
                  Deselect All
                </Button>
                <Button
                  size="sm"
                  variant="outline"
                  className="h-7 gap-1 px-2.5 text-[10px]"
                  onClick={removeSelectedRows}
                  disabled={validating || creating || selected.size === 0}
                >
                  <Trash2 className="h-3 w-3" />
                  Remove Selected
                </Button>
              </div>
            </div>
            {validating ? (
              <div className="flex items-center gap-2 px-4 py-8 text-xs text-[var(--muted)]">
                <Spinner className="h-4 w-4 text-[var(--accent)]" />
                Validating barcodes against Cloudflare R2 and ERP…
              </div>
            ) : rows.length === 0 ? (
              <p className="px-4 py-8 text-center text-xs text-[var(--muted-2)]">
                No barcodes are left in this import. Upload the Excel file again or pick another
                column.
              </p>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full min-w-[1180px] border-collapse text-left text-[11px]">
                  <thead>
                    <tr className="border-b border-[var(--border)] bg-[var(--surface-2)]/60 text-[9px] uppercase tracking-[0.14em] text-[var(--muted-2)]">
                      <th className="px-3 py-2 font-semibold">Select</th>
                      <th className="px-2 py-2 font-semibold">#</th>
                      <th className="px-2 py-2 font-semibold">Barcode</th>
                      <th className="px-2 py-2 font-semibold">Original image</th>
                      <th className="px-2 py-2 font-semibold">R2 folder</th>
                      <th className="px-2 py-2 font-semibold">ERP Print Description</th>
                      <th className="px-2 py-2 font-semibold">Item code</th>
                      <th className="px-2 py-2 font-semibold">Ref images</th>
                      <th className="px-2 py-2 font-semibold">R2 status</th>
                      <th className="px-2 py-2 font-semibold">ERP status</th>
                      <th className="px-2 py-2 font-semibold">Existing generation</th>
                      <th className="px-2 py-2 font-semibold">Action</th>
                    </tr>
                  </thead>
                  <tbody>
                    {rows.map((row) => {
                      const checked = row.ready && selected.has(row.barcode);
                      const firstImage = row.images[0];
                      return (
                        <tr
                          key={row.barcode}
                          className={cn(
                            "border-b border-[var(--border)]/70 align-top",
                            !row.ready && "bg-red-500/[0.03]",
                          )}
                        >
                          <td className="px-3 py-2">
                            <input
                              type="checkbox"
                              checked={checked}
                              disabled={!row.ready || creating}
                              aria-label={`Select barcode ${row.barcode}`}
                              onChange={() => toggleRow(row.barcode)}
                              className="h-4 w-4 accent-[var(--accent)] disabled:cursor-not-allowed disabled:opacity-40"
                            />
                          </td>
                          <td className="px-2 py-2 text-[var(--muted-2)]">{row.serial}</td>
                          <td className="px-2 py-2">
                            <span className="font-mono text-[11px] font-semibold text-[var(--ink)]">
                              {row.barcode}
                            </span>
                            <span className="mt-0.5 block text-[9px] text-[var(--muted-2)]">
                              Excel row {row.rowNumber}
                            </span>
                            {row.issues.length > 0 ? (
                              <span className="mt-1 block max-w-[220px] text-[9px] leading-snug text-amber-700 dark:text-amber-300">
                                {row.issues.join(" · ")}
                              </span>
                            ) : null}
                          </td>
                          <td className="px-2 py-2">
                            {firstImage ? (
                              <div className="relative w-fit">
                                <img
                                  src={firstImage.url}
                                  alt={`Original product image for ${row.barcode}`}
                                  title={row.images.map((image) => image.fileName).join(", ")}
                                  className="h-14 w-11 rounded-lg border border-[var(--border)] object-cover"
                                />
                                {row.imageCount > 1 ? (
                                  <span className="absolute -bottom-1 -right-1 rounded-full bg-[var(--ink)] px-1.5 py-0.5 text-[8px] font-semibold text-[var(--canvas)]">
                                    +{row.imageCount - 1}
                                  </span>
                                ) : null}
                              </div>
                            ) : (
                              <span className="flex h-14 w-11 items-center justify-center rounded-lg border border-dashed border-[var(--border)] text-[var(--muted-2)]">
                                <X className="h-4 w-4" />
                              </span>
                            )}
                          </td>
                          <td className="px-2 py-2 font-mono text-[10px] text-[var(--muted)]">
                            {row.folder ? `images/${row.folder}/` : "—"}
                          </td>
                          <td className="max-w-[260px] px-2 py-2">
                            {row.printDescription ? (
                              <span className="text-[11px] leading-snug text-[var(--ink)]">
                                {row.printDescription}
                              </span>
                            ) : (
                              <span className="text-[10px] italic text-[var(--muted-2)]">
                                No Print Description
                              </span>
                            )}
                          </td>
                          <td className="px-2 py-2 font-mono text-[10px] text-[var(--muted)]">
                            {row.itemCode || "—"}
                          </td>
                          <td className="px-2 py-2 text-[11px] text-[var(--muted)]">
                            {row.imageCount}
                          </td>
                          <td className="px-2 py-2">
                            <Badge variant={R2_STATUS_VARIANT[row.r2Status]}>
                              {R2_STATUS_LABELS[row.r2Status]}
                            </Badge>
                            {row.r2Message && row.r2Status !== "found" ? (
                              <span className="mt-1 block max-w-[180px] text-[9px] leading-snug text-[var(--muted-2)]">
                                {row.r2Message}
                              </span>
                            ) : null}
                          </td>
                          <td className="px-2 py-2">
                            <Badge variant={ERP_MATCH_BADGE_VARIANT[row.erpStatus]}>
                              {ERP_MATCH_STATUS_LABELS[row.erpStatus]}
                            </Badge>
                            {row.erpMatchCode ? (
                              <span className="mt-1 block font-mono text-[9px] text-[var(--muted-2)]">
                                {row.erpMatchCode}
                              </span>
                            ) : null}
                          </td>
                          <td className="px-2 py-2">
                            <Badge variant={EXISTING_STATUS_VARIANT[row.existingStatus]}>
                              {EXISTING_STATUS_LABELS[row.existingStatus]}
                            </Badge>
                            {row.existingJobName ? (
                              <span className="mt-1 block max-w-[160px] truncate text-[9px] text-[var(--muted-2)]">
                                {row.existingJobName}
                              </span>
                            ) : null}
                          </td>
                          <td className="px-2 py-2">
                            <button
                              type="button"
                              aria-label={`Remove barcode ${row.barcode} from this import`}
                              title="Remove from this import"
                              disabled={creating}
                              onClick={() => removeRow(row.barcode)}
                              className="flex h-7 w-7 items-center justify-center rounded-full text-[var(--muted-2)] transition hover:bg-[var(--surface-2)] hover:text-[var(--danger)] disabled:opacity-40"
                            >
                              <Trash2 className="h-3.5 w-3.5" />
                            </button>
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            )}
          </Card>
        </>
      ) : null}

     {/* 4. Generation configuration + explicit paid confirmation */}
      {validation ? (
        <div className="grid gap-5 xl:grid-cols-[1.05fr_1fr]">
          <Card className="min-w-0 overflow-hidden">
            <div className="flex items-center justify-between gap-2 border-b border-[var(--border)] px-4 py-3">
              <div className="flex items-center gap-2">
                <span className="flex h-7 w-7 items-center justify-center rounded-lg bg-[var(--surface-2)] text-[var(--accent)]">
                  <FileText className="h-3.5 w-3.5" />
                </span>
                <p className="text-sm font-medium text-[var(--ink)]">Generation configuration</p>
              </div>
              <span className="text-[10px] text-[var(--muted-2)]">Applies to every selected barcode</span>
            </div>

            <div className="space-y-4 px-4 py-4">
              <Field label="Batch name">
                <Input
                  value={jobName}
                  maxLength={100}
                  onChange={(event) => setJobName(event.target.value)}
                  placeholder="Excel barcode catalog"
                />
              </Field>

              <AiProviderPicker
                provider={provider}
                onSelect={onSelectProvider}
                onRetry={onRetryConnection}
                serverImageModel={serverImageModel}
                serverGeminiModel={serverGeminiModel}
                connectionState={connectionState}
                connectionMessage={connectionMessage}
              />
              <p className="-mt-2 text-[10px] leading-relaxed text-[var(--muted-2)]">
                Used for product analysis, fidelity checks and image generation for this batch. The
                selected provider and model are saved with the job.
              </p>

              <div>
                <p className="mb-1.5 text-[10px] font-semibold uppercase tracking-[0.18em] text-[var(--muted)]">
                  Prompt template
                </p>
                <Field
                  label="Prompt"
                  hint='Leave on "Auto (per barcode)" to build every barcode prompt automatically from its ERP Print Description. Pick a template to use the same prompt template for every barcode in this Excel.'
                >
                  <Select
                    value={promptTemplateId}
                    onChange={(event) => setPromptTemplateId(event.target.value)}
                  >
                    <option value="">Auto (per barcode)</option>
                    {templates.map((item) => (
                      <option key={item.id} value={item.id}>
                        {item.name}
                      </option>
                    ))}
                  </Select>
                </Field>
                {selectedPromptTemplate ? (
                  <p className="mt-2 rounded-lg bg-[var(--surface-2)] px-2.5 py-2 text-[10px] leading-relaxed text-[var(--muted)]">
                    {selectedPromptTemplate.name} will be used for every barcode in this Excel. {selectedPromptTemplate.description}
                  </p>
                ) : null}
              </div>

              {selectedPromptTemplate ? null : (
                <div>
                  <p className="mb-1.5 text-[10px] font-semibold uppercase tracking-[0.18em] text-[var(--muted)]">
                    Presentation
                  </p>
                  <div className="grid gap-2 sm:grid-cols-3">
                    {EXCEL_PRESENTATION_OPTIONS.filter(
                      (option) => option.id !== "custom-template",
                    ).map((option) => (
                      <button
                        key={option.id}
                        type="button"
                        aria-pressed={presentation === option.id}
                        onClick={() => setPresentation(option.id)}
                        className={cn(
                          "rounded-xl border px-3 py-2 text-left transition",
                          presentation === option.id
                            ? "border-[var(--accent)] bg-[var(--accent-soft)]/40"
                            : "border-[var(--border)] hover:border-[var(--border-strong)]",
                        )}
                      >
                        <span className="block text-[11px] font-semibold text-[var(--ink)]">
                          {option.label}
                        </span>
                        <span className="mt-0.5 block text-[10px] leading-relaxed text-[var(--muted-2)]">
                          {option.description}
                        </span>
                      </button>
                    ))}
                  </div>
                  <p className="mt-1.5 text-[10px] leading-relaxed text-[var(--muted-2)]">
                    Smart Auto builds each barcode prompt from its own ERP Print Description and product
                    analysis. Choose a Prompt template above to use one template for the entire Excel.
                  </p>
                </div>
              )}

              <div className="grid gap-3 sm:grid-cols-2">
                <Field
                  label="Model or mannequin"
                  hint='Leave on "Auto (recommended)" to let the presentation choose the matching mannequin or model.'
                >
                  <Select value={subjectId} onChange={(event) => setSubjectId(event.target.value)}>
                    <option value="">Auto (recommended)</option>
                    <optgroup label="Quick presets">
                      {SUBJECTS.map((item) => (
                        <option key={item.id} value={item.id}>
                          {item.name}
                        </option>
                      ))}
                    </optgroup>
                    <optgroup label="Model library">
                      {MODEL_LIBRARY.map((item) => (
                        <option key={item.id} value={item.id}>
                          {item.name} · {item.group}
                        </option>
                      ))}
                    </optgroup>
                    {customModels.length ? (
                      <optgroup label="Custom models">
                        {customModels.map((item) => (
                          <option key={item.id} value={item.id}>
                            {item.name} · Custom
                          </option>
                        ))}
                      </optgroup>
                    ) : null}
                  </Select>
                </Field>
                <Field
                  label="Background"
                  hint='Leave on "Auto (recommended)" to use the background that matches the product type.'
                >
                  <Select
                    value={backgroundId}
                    onChange={(event) => setBackgroundId(event.target.value)}
                  >
                    <option value="">Auto (recommended)</option>
                    {BACKGROUNDS.map((item) => (
                      <option key={item.id} value={item.id}>
                        {item.name}
                      </option>
                    ))}
                  </Select>
                </Field>
              </div>
              {subject?.referenceImage ? (
                <div className="flex items-center gap-2.5 rounded-xl border border-[var(--border)] bg-[var(--surface-2)]/60 p-2">
                  <img
                    src={subject.referenceImage}
                    alt={`${subject.name} model reference`}
                    className="h-16 w-12 shrink-0 rounded-lg object-cover object-top"
                  />
                  <p className="text-[10px] leading-relaxed text-[var(--muted)]">
                    <span className="font-medium text-[var(--ink)]">Model reference included.</span>{" "}
                    Face, hair and build come from this {subject.name} reference image for every
                    barcode. Your product replaces the clothing in it.
                  </p>
                </div>
              ) : subject ? (
                <p className="text-[10px] text-[var(--muted-2)]">{subject.description}</p>
              ) : null}

              <div className="grid gap-3 sm:grid-cols-3">
                <Field label="Image quality">
                  <Select
                    value={quality}
                    onChange={(event) =>
                      setQuality(event.target.value as "low" | "medium" | "high")
                    }
                  >
                    {QUALITY_OPTIONS.map((item) => (
                      <option key={item.id} value={item.id}>
                        {item.label}
                      </option>
                    ))}
                  </Select>
                </Field>
                <Field label="Aspect ratio">
                  <Select
                    value={aspect}
                    onChange={(event) =>
                      setAspect(event.target.value as "portrait" | "square" | "landscape")
                    }
                  >
                    {ASPECT_OPTIONS.map((item) => (
                      <option key={item.id} value={item.id}>
                        {item.label} · {item.note}
                      </option>
                    ))}
                  </Select>
                </Field>
                <Field label="Images per barcode" hint="Default is one generated image per barcode.">
                  <Select
                    value={String(imagesPerBarcode)}
                    onChange={(event) => setImagesPerBarcode(Number(event.target.value))}
                  >
                    {[1, 2, 3, 4].map((value) => (
                      <option key={value} value={value}>
                        {value}
                      </option>
                    ))}
                  </Select>
                </Field>
              </div>

              <Field
                label="Maximum generation budget (USD)"
                hint="Paid generation stops once this budget is reached across the whole batch."
              >
                <Input
                  type="number"
                  min={0}
                  step={0.5}
                  value={maxBudgetUsd}
                  disabled={processingMode === "analyze_only"}
                  onChange={(event) => setMaxBudgetUsd(event.target.value)}
                />
              </Field>

              <div>
                <p className="mb-1.5 text-[10px] font-semibold uppercase tracking-[0.18em] text-[var(--muted)]">
                  Processing mode
                </p>
                <div className="grid gap-2 sm:grid-cols-2">
                  {CATALOG_PROCESSING_MODE_OPTIONS.map((option) => (
                    <button
                      key={option.id}
                      type="button"
                      aria-pressed={processingMode === option.id}
                      onClick={() => setProcessingMode(option.id)}
                      className={cn(
                        "rounded-xl border px-3 py-2 text-left transition",
                        processingMode === option.id
                          ? "border-[var(--accent)] bg-[var(--accent-soft)]/40"
                          : "border-[var(--border)] hover:border-[var(--border-strong)]",
                      )}
                    >
                      <span className="block text-[11px] font-semibold text-[var(--ink)]">
                        {option.label}
                      </span>
                      <span className="mt-0.5 block text-[10px] leading-relaxed text-[var(--muted-2)]">
                        {option.description}
                      </span>
                    </button>
                  ))}
                </div>
              </div>

              <label className="flex items-start gap-2.5 rounded-xl border border-[var(--border)] bg-[var(--surface-2)]/40 p-3">
                <input
                  type="checkbox"
                  checked={skipGenerated}
                  onChange={(event) => setSkipGenerated(event.target.checked)}
                  className="mt-0.5 h-4 w-4 accent-[var(--accent)]"
                />
                <span>
                  <span className="block text-[11px] font-medium text-[var(--ink)]">
                    Skip previously generated images
                  </span>
                  <span className="mt-0.5 block text-[10px] leading-relaxed text-[var(--muted-2)]">
                    Enabled by default. Barcodes that were already generated are skipped instead of
                    being paid for again.
                  </span>
                </span>
              </label>

              <label className="flex items-start gap-2.5 rounded-xl border border-[var(--border)] bg-[var(--surface-2)]/40 p-3">
                <input
                  type="checkbox"
                  checked={allowMissingFallback}
                  onChange={(event) => toggleFallback(event.target.checked)}
                  disabled={validating || creating}
                  className="mt-0.5 h-4 w-4 accent-[var(--accent)]"
                />
                <span>
                  <span className="block text-[11px] font-medium text-[var(--ink)]">
                    Allow AI-only classification when ERP data is missing
                  </span>
                  <span className="mt-0.5 block text-[10px] leading-relaxed text-[var(--muted-2)]">
                    Off by default. Barcodes without an ERP record or Print Description stay flagged
                    for review and are never silently ignored. Conflicting ERP records always
                    require manual review. Enabling this re-validates the preview table above.
                  </span>
                </span>
              </label>
            </div>
          </Card>

          <Card className="min-w-0 overflow-hidden">
            <div className="flex items-center gap-2 border-b border-[var(--border)] px-4 py-3">
              <span className="flex h-7 w-7 items-center justify-center rounded-lg bg-[var(--surface-2)] text-[var(--accent)]">
                <Play className="h-3.5 w-3.5" />
              </span>
              <p className="text-sm font-medium text-[var(--ink)]">Estimated cost and start</p>
            </div>
            <div className="space-y-4 px-4 py-4">
              <div className="rounded-2xl border border-[var(--border)] bg-[var(--surface-2)]/50 p-4">
                <p className="text-[10px] font-semibold uppercase tracking-[0.18em] text-[var(--muted)]">
                  Estimated cost
                </p>
                {processingMode === "analyze_generate" ? (
                  <>
                    <p className="font-display mt-1 text-2xl text-[var(--ink)]">
                      {formatUsd(totalEstimateUsd)}{" "}
                      <span className="text-sm text-[var(--muted)]">
                        ≈ {formatInr(totalEstimateUsd * settings.usdToInr)}
                      </span>
                    </p>
                    <p className="mt-1 text-[10px] leading-relaxed text-[var(--muted-2)]">
                      {formatUsd(perImageUsd)} per product ({imagesPerBarcode} image
                      {imagesPerBarcode === 1 ? "" : "s"}) × {selectedRows.length} selected barcode
                      {selectedRows.length === 1 ? "" : "s"} · {qualityOption.label} quality ·{" "}
                      {aspectOption.label} · {imageModelLabel(activeModel)}. This is an estimate only.
                      The final cost comes from the token usage the provider returns after each
                      product. The maximum generation budget caps total spend.
                    </p>
                  </>
                ) : (
                  <p className="mt-1 text-xs leading-relaxed text-[var(--muted)]">
                    Analyze Only identifies products, reads their attributes, picks an existing
                    template and builds each product-specific prompt. No paid image generation runs.
                  </p>
                )}
              </div>

              {processingMode === "analyze_generate" ? (
                <label className="flex items-start gap-2.5 rounded-xl border border-amber-500/40 bg-amber-500/5 p-3">
                  <input
                    type="checkbox"
                    checked={confirmPaid}
                    onChange={(event) => setConfirmPaid(event.target.checked)}
                    className="mt-0.5 h-4 w-4 accent-[var(--accent)]"
                  />
                  <span>
                    <span className="block text-[11px] font-medium text-[var(--ink)]">
                      I confirm paid AI image generation
                    </span>
                    <span className="mt-0.5 block text-[10px] leading-relaxed text-[var(--muted-2)]">
                      I authorise the worker to generate up to{" "}
                      {selectedRows.length * imagesPerBarcode} catalog image
                      {selectedRows.length * imagesPerBarcode === 1 ? "" : "s"} for{" "}
                      {selectedRows.length} selected barcode{selectedRows.length === 1 ? "" : "s"},
                      estimated at {formatUsd(totalEstimateUsd)} and capped at the maximum generation
                      budget. Barcodes that are not selected are never processed.
                    </span>
                  </span>
                </label>
              ) : null}

              {!queueReady ? (
                <div className="flex items-start gap-2 rounded-xl bg-amber-500/10 px-4 py-3 text-xs leading-relaxed text-amber-700 dark:text-amber-300">
                  <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" />
                  Connect Redis first. Set REDIS_URL and start the worker with npm run worker.
                </div>
              ) : null}
              {!validation.r2Configured ? (
                <div className="flex items-start gap-2 rounded-xl bg-[var(--danger)]/10 px-4 py-3 text-xs leading-relaxed text-[var(--danger)]">
                  <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" />
                  Cloudflare R2 is not configured on the server.
                </div>
              ) : null}
              {!validation.erp.available ? (
                <div className="flex items-start gap-2 rounded-xl bg-[var(--danger)]/10 px-4 py-3 text-xs leading-relaxed text-[var(--danger)]">
                  <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" />
                  <span>
                    {validation.erp.message ??
                      "The Woven Essence ERP database is unavailable. ERP-dependent processing is paused until the connection is restored."}
                  </span>
                </div>
              ) : null}
              {connectionState === "error" ? (
                <p className="text-center text-[10px] leading-relaxed text-[var(--danger)]">
                  {connectionMessage} Fix the connection above or pick the other provider before
                  starting.
                </p>
              ) : null}

              <Button
                size="sm"
                onClick={() => void startBatch()}
                disabled={
                  creating ||
                  parsing ||
                  validating ||
                  selectedRows.length === 0 ||
                  !queueReady ||
                  !validation.r2Configured ||
                  !validation.erp.available ||
                  connectionState === "error" ||
                  (processingMode === "analyze_generate" && !confirmPaid)
                }
                className="w-full gap-1.5"
              >
                {creating ? (
                  <Spinner className="h-3.5 w-3.5" />
                ) : processingMode === "analyze_generate" ? (
                  <Play className="h-3.5 w-3.5" />
                ) : (
                  <Check className="h-3.5 w-3.5" />
                )}
                {creating
                  ? "Queueing…"
                  : processingMode === "analyze_generate"
                    ? `Generate ${selectedRows.length} barcode${selectedRows.length === 1 ? "" : "s"}`
                    : `Analyze ${selectedRows.length} barcode${selectedRows.length === 1 ? "" : "s"}`}
              </Button>
              <p className="text-center text-[10px] leading-relaxed text-[var(--muted-2)]">
                Large Excel files are split into bounded child jobs of up to 25 barcodes each and
                processed by the persistent Redis/BullMQ worker. Generated images are stored under{" "}
                <code className="rounded bg-[var(--surface-2)] px-1">
                  ai-generated/catalog/&lt;folder&gt;/&lt;barcode&gt;/
                </code>{" "}
                and original R2 images are never overwritten or deleted. Closing the browser does not
                stop an active batch.
              </p>
            </div>
          </Card>
        </div>
      ) : null}

     {/* 5. Batch dashboard: progress, controls, results and exports */}
      {batchId ? (
        <section className="space-y-4">
          <div className="flex flex-wrap items-end justify-between gap-3">
            <div>
              <p className="text-[10px] font-semibold uppercase tracking-[0.2em] text-[var(--accent)]">
                Excel barcode batch
              </p>
              <h2 className="font-display mt-1 text-2xl text-[var(--ink)]">
                {batchSummary?.name ?? "Loading batch…"}
              </h2>
            </div>
            <p className="text-[10px] text-[var(--muted-2)]">
              {batchActive ? "Updating every few seconds…" : "Batch status is up to date."}
            </p>
          </div>

          {batchError ? (
            <div className="flex items-start justify-between gap-3 rounded-xl bg-[var(--danger)]/10 px-4 py-3 text-xs text-[var(--danger)]">
              <span className="flex items-start gap-2">
                <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" />
                {batchError}
              </span>
              <Button
                size="sm"
                variant="outline"
                onClick={() => setReloadToken((value) => value + 1)}
              >
                Retry
              </Button>
            </div>
          ) : null}

          {batchSummary ? (
            <Card className="overflow-hidden">
              <div className="flex flex-wrap items-start justify-between gap-3 border-b border-[var(--border)] px-5 py-4">
                <div className="min-w-0">
                  <div className="flex flex-wrap items-center gap-2">
                    <Badge variant={JOB_STATUS_VARIANT[batchSummary.status]}>
                      {BATCH_STATUS_LABELS[batchSummary.status]}
                    </Badge>
                    <span className="text-[11px] text-[var(--muted)]">
                      {batchSummary.jobCount} child job{batchSummary.jobCount === 1 ? "" : "s"} ·{" "}
                      {batchSummary.totalItems} barcode{batchSummary.totalItems === 1 ? "" : "s"}
                    </span>
                  </div>
                  {batchSummary.fileName ? (
                    <p className="mt-1 text-[11px] leading-relaxed text-[var(--muted)]">
                      Source: {batchSummary.fileName} ·{" "}
                      {EXCEL_PRESENTATION_OPTIONS.find((option) => option.id === batchSummary.presentation)?.label ??
                        batchSummary.presentation ??
                        "Smart Auto"}{" "}
                      ·{" "}
                      {CATALOG_PROCESSING_MODE_OPTIONS.find(
                        (option) => option.id === batchSummary.processingMode,
                      )?.label ?? batchSummary.processingMode ?? "Analyze Only"}{" "}
                      · {batchSummary.imagesPerBarcode ?? 1} image
                      {(batchSummary.imagesPerBarcode ?? 1) === 1 ? "" : "s"} per barcode
                    </p>
                  ) : null}
                  <p className="mt-1 text-[11px] leading-relaxed text-[var(--muted)]">
                    {batchSummary.completedItems} completed · {batchSummary.analyzedItems} analyzed ·{" "}
                    {batchSummary.processingItems} processing · {batchSummary.queuedItems} queued ·{" "}
                    {batchSummary.failedItems} failed · {batchSummary.skippedItems} skipped ·{" "}
                    {batchSummary.needsReviewItems} needs review · {batchSummary.approvedItems} approved ·{" "}
                    {batchSummary.rejectedItems} rejected
                  </p>
                  <p className="mt-1 text-[11px] text-[var(--muted)]">
                    {formatUsd(batchSummary.costUsd)} actual ·{" "}
                    {formatUsd(batchSummary.estimatedCostUsd)} estimated · budget{" "}
                    {formatUsd(batchSummary.maxBudgetUsd)}
                  </p>
                </div>
                <div className="flex flex-wrap items-center gap-1.5">
                  {canPause ? (
                    <Button
                      size="sm"
                      variant="outline"
                      className="h-8 gap-1.5 px-2.5 text-[10px]"
                      onClick={() => void handleBatchControl("stop")}
                      disabled={batchBusy}
                    >
                      {batchBusy ? (
                        <Spinner className="h-3 w-3" />
                      ) : (
                        <Pause className="h-3.5 w-3.5" />
                      )}
                      Pause
                    </Button>
                  ) : null}
                  {canResume ? (
                    <Button
                      size="sm"
                      variant="outline"
                      className="h-8 gap-1.5 px-2.5 text-[10px]"
                      onClick={() => void handleBatchControl("resume")}
                      disabled={batchBusy}
                    >
                      {batchBusy ? (
                        <Spinner className="h-3 w-3" />
                      ) : (
                        <Play className="h-3.5 w-3.5" />
                      )}
                      Resume
                    </Button>
                  ) : null}
                  {canCancel ? (
                    <Button
                      size="sm"
                      variant="outline"
                      className="h-8 gap-1.5 px-2.5 text-[10px] text-[var(--danger)]"
                      onClick={() => void handleBatchControl("cancel")}
                      disabled={batchBusy}
                    >
                      <Ban className="h-3.5 w-3.5" />
                      Cancel
                    </Button>
                  ) : null}
                  <Button
                    size="sm"
                    variant="outline"
                    className="h-8 gap-1.5 px-2.5 text-[10px]"
                    onClick={() => setReloadToken((value) => value + 1)}
                  >
                    <RefreshCw className="h-3.5 w-3.5" />
                    Refresh
                  </Button>
                </div>
              </div>
              <div className="px-5 py-4">
                <div className="flex items-center justify-between text-[11px] text-[var(--muted)]">
                  <span>
                    {batchFinished} of {batchSummary.totalItems} barcode
                    {batchSummary.totalItems === 1 ? "" : "s"} finished
                  </span>
                  <span>{batchPercent}%</span>
                </div>
                <div className="mt-2 h-1.5 overflow-hidden rounded-full bg-[var(--surface-2)]">
                  <div
                    className={cn(
                      "h-full rounded-full transition-all duration-500",
                      batchSummary.status === "failed" ? "bg-[var(--danger)]" : "bg-[var(--accent)]",
                    )}
                    style={{ width: `${batchPercent}%` }}
                  />
                </div>
                {batchSummary.error ? (
                  <p className="mt-3 rounded-lg bg-[var(--danger)]/10 px-3 py-2 text-[11px] leading-relaxed text-[var(--danger)]">
                    {batchSummary.error}
                  </p>
                ) : null}
                {batchSummary.status === "queued" ? (
                  <p className="mt-3 flex items-start gap-1.5 text-[10px] leading-relaxed text-[var(--muted-2)]">
                    <Clock className="mt-0.5 h-3 w-3 shrink-0" />
                    Waiting for the worker. Start it in a second terminal with{" "}
                    <code className="rounded bg-[var(--surface-2)] px-1">npm run worker</code>.
                  </p>
                ) : null}

                <div className="mt-4 flex flex-wrap gap-2">
                  <a
                    href={`/api/bulk/excel/batch/${batchId}/zip?scope=all`}
                    download
                    className={cn(
                      buttonVariants({ size: "sm", variant: "outline" }),
                      "h-8 gap-1.5 px-2.5 text-[10px]",
                    )}
                  >
                    <Download className="h-3.5 w-3.5" />
                    Download All Generated Images (ZIP)
                  </a>
                  {selectedResultIds.length > 0 ? (
                    <a
                      href={`/api/bulk/excel/batch/${batchId}/zip?scope=selected&itemIds=${encodeURIComponent(selectedResultIds.join(","))}`}
                      download
                      className={cn(
                        buttonVariants({ size: "sm", variant: "outline" }),
                        "h-8 gap-1.5 px-2.5 text-[10px]",
                      )}
                    >
                      <Download className="h-3.5 w-3.5" />
                      Download Selected Images ({selectedResultIds.length})
                    </a>
                  ) : (
                    <span
                      className={cn(
                        buttonVariants({ size: "sm", variant: "outline" }),
                        "h-8 cursor-not-allowed gap-1.5 px-2.5 text-[10px] opacity-50",
                      )}
                      title="Select results in the table below to export only those images"
                    >
                      <Download className="h-3.5 w-3.5" />
                      Download Selected Images (0)
                    </span>
                  )}
                  <a
                    href={`/api/bulk/excel/batch/${batchId}/zip?scope=approved`}
                    download
                    className={cn(
                      buttonVariants({ size: "sm", variant: "outline" }),
                      "h-8 gap-1.5 px-2.5 text-[10px]",
                    )}
                  >
                    <Download className="h-3.5 w-3.5" />
                    Download Approved Images
                  </a>
                  <a
                    href={`/api/bulk/excel/batch/${batchId}/failed`}
                    download
                    className={cn(
                      buttonVariants({ size: "sm", variant: "outline" }),
                      "h-8 gap-1.5 px-2.5 text-[10px]",
                    )}
                  >
                    <Download className="h-3.5 w-3.5" />
                    Download Failed Barcode List
                  </a>
                  <a
                    href={`/api/bulk/excel/batch/${batchId}/report`}
                    download
                    className={cn(
                      buttonVariants({ size: "sm", variant: "outline" }),
                      "h-8 gap-1.5 px-2.5 text-[10px]",
                    )}
                  >
                    <Download className="h-3.5 w-3.5" />
                    Download Generation Report (Excel)
                  </a>
                </div>
                <p className="mt-2 text-[10px] leading-relaxed text-[var(--muted-2)]">
                  ZIP files keep barcode-based filenames (for example{" "}
                  <code className="rounded bg-[var(--surface-2)] px-1">12A/12A1456_1.webp</code>) so
                  generated images map straight back to ERP products. Every generated image needs a
                  human review before it is published to the live website.
                </p>
              </div>
            </Card>
          ) : (
            <Card className="flex items-center gap-2 px-4 py-6 text-xs text-[var(--muted)]">
              <Spinner className="h-4 w-4 text-[var(--accent)]" />
              Loading batch status…
            </Card>
          )}

          {batchItems.length > 0 ? (
            <Card className="min-w-0 overflow-hidden">
              <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[var(--border)] px-4 py-3">
                <div>
                  <p className="text-sm font-medium text-[var(--ink)]">Generation results</p>
                  <p className="mt-0.5 text-[10px] text-[var(--muted-2)]">
                    {batchItems.length} barcode{batchItems.length === 1 ? "" : "s"} in this batch ·
                    tick rows with a generated image to download only those
                  </p>
                </div>
                {resultSelection.size > 0 ? (
                  <Button
                    size="sm"
                    variant="outline"
                    className="h-7 px-2.5 text-[10px]"
                    onClick={() => setResultSelection(new Set())}
                  >
                    Clear selection
                  </Button>
                ) : null}
              </div>
              <div className="overflow-x-auto">
                <table className="w-full min-w-[1320px] border-collapse text-left text-[11px] align-top">
                  <thead>
                    <tr className="border-b border-[var(--border)] bg-[var(--surface-2)]/60 text-[9px] uppercase tracking-[0.14em] text-[var(--muted-2)]">
                      <th className="px-3 py-2 font-semibold">Pick</th>
                      <th className="px-2 py-2 font-semibold">Barcode</th>
                      <th className="px-2 py-2 font-semibold">Print Description</th>
                      <th className="px-2 py-2 font-semibold">Original</th>
                      <th className="px-2 py-2 font-semibold">Generated</th>
                      <th className="px-2 py-2 font-semibold">Template</th>
                      <th className="px-2 py-2 font-semibold">Quality score</th>
                      <th className="px-2 py-2 font-semibold">Cost</th>
                      <th className="px-2 py-2 font-semibold">Status</th>
                      <th className="px-2 py-2 font-semibold">Actions</th>
                    </tr>
                  </thead>
                  <tbody>
                    {batchItems.map(({ jobId, item }) => {
                      const generatedUrl = itemGeneratedUrl(item);
                      const originalUrl = item.productImages[0] ?? "";
                      const description = itemDescription(item);
                      const canApprove = item.status === "completed" && item.reviewStatus !== "approved";
                      const canReject = item.status === "completed" && item.reviewStatus !== "rejected";
                      const canRegenerate =
                        item.status === "completed" && item.reviewStatus !== "approved";
                      const canRetry =
                        item.status === "failed" || item.status === "needs_review" || item.status === "skipped";
                      const busy = resultBusy === item.id;
                      const artifactError =
                        item.error ??
                        item.lastRegenerationError ??
                        (item.status === "needs_review" ? item.reviewReason : undefined);
                      return (
                        <tr key={item.id} className="border-b border-[var(--border)]/70 align-top">
                          <td className="px-3 py-2">
                            <input
                              type="checkbox"
                              checked={resultSelection.has(item.id)}
                              disabled={!generatedUrl}
                              aria-label={`Select generated image for ${item.barcode ?? item.label}`}
                              onChange={() => toggleResultSelection(item.id)}
                              className="h-4 w-4 accent-[var(--accent)] disabled:opacity-30"
                            />
                          </td>
                          <td className="px-2 py-2">
                            <span className="font-mono text-[11px] font-semibold text-[var(--ink)]">
                              {item.barcode ?? item.sourceProductKey ?? `#${item.index + 1}`}
                            </span>
                            {item.sourceFolder ? (
                              <span className="mt-0.5 block text-[9px] text-[var(--muted-2)]">
                                images/{item.sourceFolder}/
                              </span>
                            ) : null}
                            {item.reviewReason ? (
                              <span className="mt-1 block max-w-[220px] text-[9px] leading-snug text-amber-700 dark:text-amber-300">
                                {item.reviewReason}
                              </span>
                            ) : null}
                          </td>
                          <td className="max-w-[220px] px-2 py-2">
                            {description ? (
                              <span className="text-[11px] leading-snug text-[var(--ink)]">
                                {description}
                              </span>
                            ) : (
                              <span className="text-[10px] italic text-[var(--muted-2)]">—</span>
                            )}
                            {item.erp?.productCategory ? (
                              <span className="mt-0.5 block text-[9px] text-[var(--muted-2)]">
                                {item.erp.productCategory}
                              </span>
                            ) : null}
                          </td>
                          <td className="px-2 py-2">
                            {originalUrl ? (
                              <img
                                src={originalUrl}
                                alt={`Original product ${item.barcode ?? ""}`}
                                className="h-16 w-12 rounded-lg border border-[var(--border)] object-cover"
                              />
                            ) : (
                              <span className="flex h-16 w-12 items-center justify-center rounded-lg border border-dashed border-[var(--border)] text-[9px] text-[var(--muted-2)]">
                                —
                              </span>
                            )}
                          </td>
                          <td className="px-2 py-2">
                            {generatedUrl ? (
                              <img
                                src={generatedUrl}
                                alt={`Generated catalog image ${item.barcode ?? ""}`}
                                className="h-16 w-12 rounded-lg border border-[var(--border)] object-cover"
                              />
                            ) : (
                              <span className="flex h-16 w-12 items-center justify-center rounded-lg border border-dashed border-[var(--border)] text-[9px] text-[var(--muted-2)]">
                                {item.status === "processing" ? (
                                  <Spinner className="h-3.5 w-3.5 text-[var(--accent)]" />
                                ) : (
                                  "—"
                                )}
                              </span>
                            )}
                          </td>
                          <td className="px-2 py-2 text-[10px] text-[var(--muted)]">
                            {itemTemplateName(item)}
                          </td>
                          <td className="px-2 py-2 text-[11px] text-[var(--ink)]">
                            {itemQualityScore(item)}
                          </td>
                          <td className="px-2 py-2 text-[11px] text-[var(--muted)]">
                            {typeof item.costUsd === "number" && item.costUsd > 0
                              ? formatUsd(item.costUsd)
                              : "—"}
                          </td>
                          <td className="px-2 py-2">
                            <Badge variant={ITEM_STATUS_VARIANT[item.status]}>
                              {ITEM_STATUS_LABELS[item.status]}
                            </Badge>
                            {item.reviewStatus === "approved" ? (
                              <Badge variant="success" className="ml-1">
                                Approved
                              </Badge>
                            ) : item.reviewStatus === "rejected" ? (
                              <Badge variant="danger" className="ml-1">
                                Rejected
                              </Badge>
                            ) : item.status === "completed" ? (
                              <Badge variant="warning" className="ml-1">
                                Pending review
                              </Badge>
                            ) : null}
                            {item.stage && item.status === "processing" ? (
                              <span className="mt-1 block text-[9px] text-[var(--accent-strong)]">
                                {item.stage}…
                              </span>
                            ) : null}
                            {artifactError ? (
                              <span className="mt-1 block max-w-[200px] text-[9px] leading-snug text-[var(--danger)]">
                                {artifactError}
                              </span>
                            ) : null}
                          </td>
                          <td className="px-2 py-2">
                            <div className="flex flex-wrap gap-1">
                              {originalUrl || generatedUrl ? (
                                <button
                                  type="button"
                                  className={ROW_ACTION_CLASS}
                                  onClick={() => setCompareTarget({ jobId, item })}
                                >
                                  <GitCompare className="h-3 w-3" />
                                  Compare
                                </button>
                              ) : null}
                              {item.prompt ? (
                                <button
                                  type="button"
                                  className={ROW_ACTION_CLASS}
                                  onClick={() => setPromptTarget({ jobId, item })}
                                >
                                  <FileText className="h-3 w-3" />
                                  Prompt
                                </button>
                              ) : null}
                              {generatedUrl ? (
                                <a
                                  href={generatedUrl}
                                  download
                                  target="_blank"
                                  rel="noreferrer"
                                  className={ROW_ACTION_CLASS}
                                >
                                  <Download className="h-3 w-3" />
                                  Download
                                </a>
                              ) : null}
                              {canRegenerate ? (
                                <button
                                  type="button"
                                  className={ROW_ACTION_CLASS}
                                  disabled={busy}
                                  onClick={() => void handleItemAction(jobId, item, "regenerate")}
                                >
                                  <RotateCcw className="h-3 w-3" />
                                  Regenerate
                                </button>
                              ) : null}
                              {canApprove ? (
                                <button
                                  type="button"
                                  className={ROW_ACTION_CLASS}
                                  disabled={busy}
                                  onClick={() => void handleItemAction(jobId, item, "approve")}
                                >
                                  <Check className="h-3 w-3" />
                                  Approve
                                </button>
                              ) : null}
                              {canReject ? (
                                <button
                                  type="button"
                                  className={ROW_ACTION_CLASS}
                                  disabled={busy}
                                  onClick={() => void handleItemAction(jobId, item, "reject")}
                                >
                                  <Ban className="h-3 w-3" />
                                  Reject
                                </button>
                              ) : null}
                              {canRetry ? (
                                <button
                                  type="button"
                                  className={ROW_ACTION_CLASS}
                                  disabled={busy}
                                  onClick={() => void handleItemAction(jobId, item, "retry")}
                                >
                                  <RefreshCw className="h-3 w-3" />
                                  Retry
                                </button>
                              ) : null}
                            </div>
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            </Card>
          ) : null}
        </section>
      ) : null}

      <Dialog
        open={Boolean(compareTarget)}
        onClose={() => setCompareTarget(null)}
        title="Compare original and generated"
        description={
          compareTarget
            ? `${compareTarget.item.barcode ?? compareTarget.item.label} · ${itemDescription(compareTarget.item) || "No Print Description"}`
            : undefined
        }
        size="xl"
        footer={
          <Button size="sm" variant="outline" onClick={() => setCompareTarget(null)}>
            Close
          </Button>
        }
      >
        {compareTarget ? (
          <div className="grid gap-4 sm:grid-cols-2">
            <div>
              <p className="mb-1.5 text-[10px] font-semibold uppercase tracking-[0.16em] text-[var(--muted)]">
                Original product photo
              </p>
              {compareTarget.item.productImages[0] ? (
                <img
                  src={compareTarget.item.productImages[0]}
                  alt="Original product"
                  className="w-full rounded-xl border border-[var(--border)] object-contain"
                />
              ) : (
                <p className="rounded-xl bg-[var(--surface-2)] px-3 py-6 text-center text-[11px] text-[var(--muted-2)]">
                  No original image reference.
                </p>
              )}
            </div>
            <div>
              <p className="mb-1.5 text-[10px] font-semibold uppercase tracking-[0.16em] text-[var(--muted)]">
                Generated catalog image
              </p>
              {itemGeneratedUrl(compareTarget.item) ? (
                <img
                  src={itemGeneratedUrl(compareTarget.item)}
                  alt="Generated catalog"
                  className="w-full rounded-xl border border-[var(--border)] object-contain"
                />
              ) : (
                <p className="rounded-xl bg-[var(--surface-2)] px-3 py-6 text-center text-[11px] text-[var(--muted-2)]">
                  No generated image yet.
                </p>
              )}
            </div>
            <div className="rounded-xl border border-[var(--border)] bg-[var(--surface-2)]/50 p-3 text-[10px] leading-relaxed text-[var(--muted)] sm:col-span-2">
              <p>
                <span className="font-medium text-[var(--ink)]">Template:</span>{" "}
                {itemTemplateName(compareTarget.item)} ·{" "}
                <span className="font-medium text-[var(--ink)]">Quality score:</span>{" "}
                {itemQualityScore(compareTarget.item)} ·{" "}
                <span className="font-medium text-[var(--ink)]">Status:</span>{" "}
                {ITEM_STATUS_LABELS[compareTarget.item.status]}
                {compareTarget.item.reviewStatus ? ` · ${compareTarget.item.reviewStatus}` : ""}
              </p>
              {itemDescription(compareTarget.item) ? (
                <p className="mt-1">
                  <span className="font-medium text-[var(--ink)]">Print Description:</span>{" "}
                  {itemDescription(compareTarget.item)}
                </p>
              ) : null}
              {compareTarget.item.reviewReason ? (
                <p className="mt-1 text-amber-700 dark:text-amber-300">
                  {compareTarget.item.reviewReason}
                </p>
              ) : null}
            </div>
          </div>
        ) : null}
      </Dialog>

      <Dialog
        open={Boolean(promptTarget)}
        onClose={() => setPromptTarget(null)}
        title="Generated prompt"
        description={
          promptTarget
            ? `${promptTarget.item.barcode ?? promptTarget.item.label} · ${itemTemplateName(promptTarget.item)}`
            : undefined
        }
        size="lg"
        footer={
          <Button size="sm" variant="outline" onClick={() => setPromptTarget(null)}>
            Close
          </Button>
        }
      >
        {promptTarget ? (
          promptTarget.item.prompt ? (
            <pre className="whitespace-pre-wrap rounded-xl border border-[var(--border)] bg-[var(--surface-2)] p-3 font-mono text-[11px] leading-relaxed text-[var(--muted)]">
              {promptTarget.item.prompt}
            </pre>
          ) : (
            <p className="text-xs leading-relaxed text-[var(--muted-2)]">
              The prompt has not been generated yet. Run Analyze Only or Analyze &amp; Generate for
              this barcode.
            </p>
          )
        ) : null}
      </Dialog>
    </div>
  );
}
