/* eslint-disable @next/next/no-img-element */
"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import Link from "next/link";
import {
  AlertCircle,
  Check,
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  Clock,
  Database,
  Download,
  Eye,
  FileSpreadsheet,
  FileText,
  FolderOpen,
  ImagePlus,
  Layers,
  Play,
  RefreshCw,
  X,
} from "lucide-react";
import { PageHeader } from "@/components/page-header";
import { Badge } from "@/components/ui/badge";
import { Button, buttonVariants } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Dialog } from "@/components/ui/dialog";
import { Field, Input, Select, Textarea } from "@/components/ui/input";
import { Spinner } from "@/components/ui/spinner";
import { bulkJobStatusLabel, isBulkJobActive } from "@/lib/bulk";
import { jobCounters } from "@/lib/catalog-review";
import {
  CATALOG_PRESENTATION_OPTIONS,
  CATALOG_PROCESSING_MODE_OPTIONS,
  CATALOG_PRODUCT_LIMITS,
  CATALOG_QUALITY_OPTIONS,
  ERP_MATCH_BADGE_VARIANT,
  ERP_MATCH_STATUS_LABELS,
  shouldSkipProduct,
  type CatalogFolderSummary,
  type CatalogProductLimit,
} from "@/lib/catalog-automation";
import { MODEL_LIBRARY } from "@/lib/models";
import {
  ASPECT_OPTIONS,
  BACKGROUNDS,
  DEFAULT_STYLE_REFERENCE_URL,
  GARMENT_CATEGORIES,
  LIGHTING_OPTIONS,
  POSES,
  QUALITY_OPTIONS,
  SUBJECTS,
} from "@/lib/options";
import {
  estimateGenerationCost,
  formatInr,
  formatUsd,
  imageModelLabel,
} from "@/lib/pricing";
import { buildPrompt, findSubject } from "@/lib/prompt-builder";
import type {
  AiProvider,
  AppSettings,
  BulkItem,
  BulkJobRecord,
  CatalogPresentation,
  CatalogProcessingMode,
  CatalogProductKind,
  CustomModelRecord,
  GenerationSettings,
  ModelProfile,
  TemplateRecord,
} from "@/lib/types";
import { cn, formatDateTime } from "@/lib/utils";
import { AutomationItemsTable, R2LibraryTable } from "./catalog-table";
import { AiProviderPicker, type ConnectionState } from "./ai-provider-picker";
import { ExcelBarcodeImport } from "./excel-import";
import { JobReviewBoard, type ControlPayload, type ReviewPayload } from "./review-board";

type QueuedProduct = { key: string; label: string; url: string };
type SourceMode = "manual" | "r2" | "excel";
const SOURCE_OPTIONS: { id: SourceMode; label: string; description: string }[] = [
  {
    id: "manual",
    label: "Manual Image Upload",
    description:
      "Upload product photos from your computer. One photo per product, one look for all of them.",
  },
  {
    id: "r2",
    label: "Cloudflare R2 Folder",
    description:
      "Process whole Cloudflare R2 folders with automatic barcode and ERP matching.",
  },
  {
    id: "excel",
    label: "Excel Barcode Upload",
    description:
      "Upload an Excel or CSV of barcodes. Reference images are fetched from R2 and product details from ERP automatically.",
  },
];
type ErpStatus = {
  configured: boolean;
  available: boolean;
  printDescriptionField: string | null;
  message?: string;
};

const MAX_FILE_MB = 20;
const OUTFIT_TYPES = [
  "Kurti",
  "Blouse",
  "Lehenga",
  "Gown",
  "Salwar suit",
  "Anarkali",
  "Dupatta",
  "Custom outfit",
];

const STATUS_VARIANT: Record<
  BulkJobRecord["status"],
  "default" | "accent" | "success" | "warning" | "danger"
> = {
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

function newKey(): string {
  try {
    return crypto.randomUUID();
  } catch {
    return `p-${Date.now()}-${Math.random().toString(36).slice(2)}`;
  }
}

function newRequestId(): string {
  try {
    return crypto.randomUUID();
  } catch {
    return `bulk-${Date.now()}-${Math.random().toString(36).slice(2)}`;
  }
}

function labelFromFileName(name: string): string {
  const base = name
    .replace(/\.[^.]+$/, "")
    .replace(/[_-]+/g, " ")
    .replace(/\s+/g, " ")
    .trim();
  return (base || "Product").slice(0, 80);
}

function customToProfile(item: CustomModelRecord): ModelProfile {
  return {
    id: item.id,
    name: item.name,
    group: item.group as ModelProfile["group"],
    description: item.description,
    skinTone: "",
    hair: "",
    body: "",
    prompt: item.prompt,
    custom: true,
  };
}

const PRODUCT_KIND_LABEL: Record<CatalogProductKind, string> = {
  saree: "Saree",
  fabric: "Fabric",
  "other-textile": "Other textile",
};

function ItemStatus({ item }: { item: BulkItem }) {
  if (item.status === "completed") {
    return (
      <span className="flex shrink-0 items-center gap-1.5">
        <CheckCircle2 className="h-4 w-4 text-emerald-600 dark:text-emerald-400" aria-label="Ready" />
        {item.generationId ? (
          <Link
            href={`/history?open=${item.generationId}`}
            className="text-[10px] font-medium text-[var(--accent-strong)] underline underline-offset-2"
          >
            View
          </Link>
        ) : null}
      </span>
    );
  }
  if (item.status === "analyzed") {
    return <CheckCircle2 className="h-4 w-4 shrink-0 text-[var(--accent)]" aria-label="Analyzed" />;
  }
  if (item.status === "needs_review") {
    return (
      <AlertCircle
        className="h-4 w-4 shrink-0 text-amber-600 dark:text-amber-400"
        aria-label="Needs review"
      />
    );
  }
  if (item.status === "failed") {
    return <AlertCircle className="h-4 w-4 shrink-0 text-[var(--danger)]" aria-label="Failed" />;
  }
  if (item.status === "processing") {
    return <Spinner className="h-3.5 w-3.5 shrink-0 text-[var(--accent)]" />;
  }
  if (item.status === "skipped") {
    return <Clock className="h-3.5 w-3.5 shrink-0 text-[var(--muted-2)]" aria-label="Skipped" />;
  }
  return <Clock className="h-3.5 w-3.5 shrink-0 text-[var(--muted-2)]" aria-label="Queued" />;
}

export function BulkCatalog({
  templates,
  settings,
  customModels,
  initialJobs,
  model,
  geminiModel,
  defaultProvider,
  queueConfigured,
  maxItems,
}: {
  templates: TemplateRecord[];
  settings: AppSettings;
  customModels: CustomModelRecord[];
  initialJobs: BulkJobRecord[];
  model: string;
  geminiModel: string;
  defaultProvider: AiProvider;
  queueConfigured: boolean;
  maxItems: number;
}) {
  const enabledTemplates = templates.filter((template) => template.enabled);

  const [sourceMode, setSourceMode] = useState<SourceMode>("manual");
  const [products, setProducts] = useState<QueuedProduct[]>([]);
  const [uploading, setUploading] = useState(0);
  const [uploadError, setUploadError] = useState("");
  const fileInputRef = useRef<HTMLInputElement>(null);

  const [jobName, setJobName] = useState("Product catalog");
  const [templateId, setTemplateId] = useState(enabledTemplates[0]?.id ?? "");
  const [category, setCategory] = useState("saree");
  const [subjectId, setSubjectId] = useState("black-mannequin");
  const [backgroundId, setBackgroundId] = useState("floral-showroom");
  const [poseId, setPoseId] = useState("full-length-front");
  const [lighting, setLighting] = useState("soft-studio");
  const [quality, setQuality] = useState<"low" | "medium" | "high">("medium");
  const [aspect, setAspect] = useState<"portrait" | "square" | "landscape">("portrait");
  const [count, setCount] = useState(1);
  const [outfitType, setOutfitType] = useState("Kurti");
  const [styleUrl, setStyleUrl] = useState(DEFAULT_STYLE_REFERENCE_URL);
  const [customInstructions, setCustomInstructions] = useState("");

  const [creating, setCreating] = useState(false);
  const [actionError, setActionError] = useState("");
  const [notice, setNotice] = useState("");
  const [jobs, setJobs] = useState<BulkJobRecord[]>(initialJobs);
  const [queueReady, setQueueReady] = useState(queueConfigured);
  const [refreshing, setRefreshing] = useState(false);
  const [promptOpen, setPromptOpen] = useState(false);
  const [busyJobId, setBusyJobId] = useState<string | null>(null);

  // Mandatory R2 folder selection before any catalog automation starts.
  const [folderModalOpen, setFolderModalOpen] = useState(true);
  const [folderStep, setFolderStep] = useState<"folders" | "configure">("folders");
  const [r2Folders, setR2Folders] = useState<CatalogFolderSummary[]>([]);
  const [r2Configured, setR2Configured] = useState(true);
  const [foldersMessage, setFoldersMessage] = useState("");
  const [foldersLoading, setFoldersLoading] = useState(true);
  const [foldersError, setFoldersError] = useState("");
  const [selectedFolders, setSelectedFolders] = useState<string[]>([]);
  const [previewFolder, setPreviewFolder] = useState<CatalogFolderSummary | null>(null);
  const [automationName, setAutomationName] = useState("R2 catalog automation");
  const [automationPresentation, setAutomationPresentation] =
    useState<CatalogPresentation>("auto");
  const [automationProductLimit, setAutomationProductLimit] = useState<CatalogProductLimit>(10);
  const [automationQuality, setAutomationQuality] = useState<"low" | "medium" | "high">("medium");
  const [automationMode, setAutomationMode] = useState<CatalogProcessingMode>("analyze_only");
  const [skipGenerated, setSkipGenerated] = useState(true);
  const [maxBudgetUsd, setMaxBudgetUsd] = useState("5");
  const [startingAutomation, setStartingAutomation] = useState(false);
  const [automationError, setAutomationError] = useState("");
  const [erpStatus, setErpStatus] = useState<ErpStatus | null>(null);
  const [allowMissingErpFallback, setAllowMissingErpFallback] = useState(false);
  const [syncingErp, setSyncingErp] = useState(false);
  // Manual description entry for products flagged by ERP review.
  const [descriptionTarget, setDescriptionTarget] = useState<{
    jobId: string;
    item: BulkItem;
  } | null>(null);
  const [descriptionText, setDescriptionText] = useState("");
  const [descriptionError, setDescriptionError] = useState("");
  const [savingDescription, setSavingDescription] = useState(false);

  const [provider, setProvider] = useState<AiProvider>(defaultProvider);
  const [serverImageModel, setServerImageModel] = useState(model);
  const [serverGeminiModel, setServerGeminiModel] = useState(geminiModel);
  const [connectionState, setConnectionState] = useState<ConnectionState>("checking");
  const [connectionMessage, setConnectionMessage] = useState(
    "Checking the server API key and image model.",
  );
  const [connectionRefresh, setConnectionRefresh] = useState(0);

  const recheckProvider = useCallback((next?: AiProvider) => {
    if (next) setProvider(next);
    setConnectionState("checking");
    setConnectionMessage("Checking the server API key and image model.");
    setConnectionRefresh((value) => value + 1);
  }, []);

  const customProfiles = useMemo(() => customModels.map(customToProfile), [customModels]);
  const template = useMemo(
    () => enabledTemplates.find((item) => item.id === templateId) ?? enabledTemplates[0],
    [enabledTemplates, templateId],
  );
  const subject = findSubject(subjectId, customProfiles);
  const background = BACKGROUNDS.find((item) => item.id === backgroundId) ?? BACKGROUNDS[0];
  const pose = POSES.find((item) => item.id === poseId) ?? POSES[0];
  const lightingOption = LIGHTING_OPTIONS.find((item) => item.id === lighting) ?? LIGHTING_OPTIONS[0];
  const aspectOption = ASPECT_OPTIONS.find((item) => item.id === aspect) ?? ASPECT_OPTIONS[0];
  const qualityOption = QUALITY_OPTIONS.find((item) => item.id === quality) ?? QUALITY_OPTIONS[1];
  const polling = jobs.some(
    (job) =>
      isBulkJobActive(job.status) ||
      job.items.some((item) => item.status === "processing" || item.regenerateRequested),
  );
  const activeModel = provider === "gemini" ? serverGeminiModel : serverImageModel;
  const erpUnavailable = erpStatus ? !erpStatus.available : false;

  const selectedSummaries = useMemo(
    () => r2Folders.filter((folder) => selectedFolders.includes(folder.folder)),
    [r2Folders, selectedFolders],
  );
  const selectedImageCount = selectedSummaries.reduce((sum, folder) => sum + folder.totalImages, 0);
  const selectedProductCount = selectedSummaries.reduce(
    (sum, folder) => sum + folder.productCount,
    0,
  );
  const skippedByHistory = useMemo(() => {
    let count = 0;
    for (const folder of selectedSummaries) {
      for (const product of folder.products) {
        if (shouldSkipProduct(product.status, skipGenerated, automationMode)) count += 1;
      }
    }
    return count;
  }, [selectedSummaries, skipGenerated, automationMode]);
  const eligibleCount = selectedProductCount - skippedByHistory;
  const plannedCount =
    automationProductLimit === "all"
      ? eligibleCount
      : Math.min(automationProductLimit, eligibleCount);
  const automationPerImageUsd = useMemo(
    () =>
      estimateGenerationCost({
        model: activeModel,
        quality: automationQuality,
        size: ASPECT_OPTIONS[0].size,
        promptChars: 2400,
        inputImageCount: 2,
        outputCount: 1,
        usdToInr: settings.usdToInr,
      }).breakdown.totalUsd,
    [activeModel, automationQuality, settings.usdToInr],
  );

  const fetchFolderList = useCallback(async () => {
    const response = await fetch("/api/bulk/folders", { cache: "no-store" });
    const data = (await response.json()) as {
      r2Configured?: boolean;
      folders?: CatalogFolderSummary[];
      erp?: ErpStatus;
      message?: string;
      error?: string;
    };
    if (!response.ok) {
      throw new Error(data.error ?? "The Cloudflare R2 folders could not be loaded.");
    }
    return data;
  }, []);

  const loadFolders = useCallback(async () => {
    setFoldersLoading(true);
    setFoldersError("");
    try {
      const data = await fetchFolderList();
      setR2Configured(data.r2Configured !== false);
      setFoldersMessage(data.message ?? "");
      setErpStatus(data.erp ?? null);
      const list = data.folders ?? [];
      setR2Folders(list);
      setSelectedFolders((previous) =>
        previous.filter((name) => list.some((folder) => folder.folder === name)),
      );
    } catch (error) {
      setFoldersError(
        error instanceof Error ? error.message : "The Cloudflare R2 folders could not be loaded.",
      );
    } finally {
      setFoldersLoading(false);
    }
  }, [fetchFolderList]);

  useEffect(() => {
    let cancelled = false;
    void (async () => {
      try {
        const data = await fetchFolderList();
        if (cancelled) return;
        setR2Configured(data.r2Configured !== false);
        setFoldersMessage(data.message ?? "");
        const list = data.folders ?? [];
        setR2Folders(list);
        setSelectedFolders((previous) =>
          previous.filter((name) => list.some((folder) => folder.folder === name)),
        );
      } catch (error) {
        if (cancelled) return;
        setFoldersError(
          error instanceof Error ? error.message : "The Cloudflare R2 folders could not be loaded.",
        );
      } finally {
        if (!cancelled) setFoldersLoading(false);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [fetchFolderList]);

  const promptSettings: GenerationSettings = useMemo(
    () => ({
      category,
      templateId: template?.id ?? "",
      templateName: template?.name,
      subjectId,
      subjectName: subject?.name,
      backgroundId: background.id,
      backgroundName: background.name,
      poseId: pose.id,
      poseName: pose.name,
      lighting: lightingOption.id,
      quality,
      qualityLabel: qualityOption.label,
      aspectRatio: aspect,
      size: aspectOption.size,
      count,
    }),
    [
      category,
      template?.id,
      template?.name,
      subjectId,
      subject?.name,
      background.id,
      background.name,
      pose.id,
      pose.name,
      lightingOption.id,
      quality,
      qualityOption.label,
      aspect,
      aspectOption.size,
      count,
    ],
  );

  const previewPrompt = useMemo(() => {
    if (!template) return "";
    return buildPrompt({
      template,
      settings: promptSettings,
      attributes: {},
      customInstructions,
      styleReferenceSupplied: Boolean(styleUrl.trim()),
      subjectReferenceSupplied: Boolean(subject?.referenceImage),
      productImageCount: 1,
      outfitType,
      subject,
    });
  }, [template, promptSettings, customInstructions, styleUrl, subject, outfitType]);

  const perProductEstimate = useMemo(
    () =>
      estimateGenerationCost({
        model: activeModel,
        quality,
        size: aspectOption.size,
        promptChars: previewPrompt.length,
        inputImageCount:
          1 + (styleUrl.trim() ? 1 : 0) + (subject?.referenceImage ? 1 : 0),
        outputCount: count,
        usdToInr: settings.usdToInr,
      }),
    [
      activeModel,
      quality,
      aspectOption.size,
      previewPrompt.length,
      styleUrl,
      subject?.referenceImage,
      count,
      settings.usdToInr,
    ],
  );
  const totalEstimateUsd = perProductEstimate.breakdown.totalUsd * products.length;

  // Load provider model names from the server on first render.
  useEffect(() => {
    void fetch("/api/images/generate")
      .then((r) => r.json())
      .then(
        (data: {
          providers?: { openai?: { model?: string }; gemini?: { model?: string } };
        }) => {
          if (data.providers?.openai?.model) setServerImageModel(data.providers.openai.model);
          if (data.providers?.gemini?.model) setServerGeminiModel(data.providers.gemini.model);
        },
      )
      .catch(() => {
        // Non-fatal: the props already carry the configured model names.
      });
  }, []);

  useEffect(() => {
    let cancelled = false;
    void (async () => {
      try {
        const response = await fetch(`/api/images/status?provider=${provider}`, {
          cache: "no-store",
        });
        const data = (await response.json()) as {
          status?: string;
          imageModel?: string;
          message?: string;
          error?: string;
        };
        if (cancelled) return;
        if (data.imageModel) {
          if (provider === "gemini") setServerGeminiModel(data.imageModel);
          else setServerImageModel(data.imageModel);
        }
        if (!response.ok || data.status !== "connected") {
          throw new Error(data.error ?? "The API connection could not be verified.");
        }
        setConnectionState("connected");
        setConnectionMessage(data.message ?? "The configured image model is reachable.");
      } catch (error) {
        if (cancelled) return;
        setConnectionState("error");
        setConnectionMessage(
          error instanceof Error ? error.message : "The API connection could not be verified.",
        );
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [provider, connectionRefresh]);

  useEffect(() => {
    if (!polling) return;
    let cancelled = false;
    const timer = window.setInterval(async () => {
      try {
        const response = await fetch("/api/bulk", { cache: "no-store" });
        if (!response.ok) return;
        const data = (await response.json()) as {
          jobs?: BulkJobRecord[];
          queueConfigured?: boolean;
        };
        if (cancelled) return;
        if (data.jobs) setJobs(data.jobs);
        if (typeof data.queueConfigured === "boolean") setQueueReady(data.queueConfigured);
      } catch {
        // Keep polling; the next tick can recover.
      }
    }, 3000);
    return () => {
      cancelled = true;
      window.clearInterval(timer);
    };
  }, [polling]);

  async function handleFiles(fileList: File[]) {
    setUploadError("");
    setNotice("");
    const files = fileList.slice(0, Math.max(0, maxItems - products.length));
    if (!files.length) {
      setUploadError(`You can queue up to ${maxItems} products in one job.`);
      return;
    }
    if (fileList.length > files.length) {
      setUploadError(`Only ${files.length} file(s) were added. A job takes up to ${maxItems} products.`);
    }
    setUploading((value) => value + files.length);
    for (const file of files) {
      try {
        if (!["image/jpeg", "image/png", "image/webp"].includes(file.type)) {
          throw new Error(`${file.name}: use a JPG, PNG or WebP image.`);
        }
        if (file.size > MAX_FILE_MB * 1024 * 1024) {
          throw new Error(`${file.name}: the image is larger than ${MAX_FILE_MB} MB.`);
        }
        const form = new FormData();
        form.append("file", file);
        const response = await fetch("/api/upload", { method: "POST", body: form });
        const data = (await response.json()) as { url?: string; error?: string };
        if (!response.ok || !data.url) {
          throw new Error(data.error ?? `${file.name}: the upload failed.`);
        }
        const url = data.url;
        setProducts((previous) =>
          previous.length < maxItems
            ? [...previous, { key: newKey(), label: labelFromFileName(file.name), url }]
            : previous,
        );
      } catch (error) {
        setUploadError(error instanceof Error ? error.message : "An upload failed.");
      } finally {
        setUploading((value) => value - 1);
      }
    }
  }

  async function refresh() {
    setRefreshing(true);
    try {
      const response = await fetch("/api/bulk", { cache: "no-store" });
      const data = (await response.json()) as {
        jobs?: BulkJobRecord[];
        queueConfigured?: boolean;
        error?: string;
      };
      if (!response.ok || !data.jobs) {
        throw new Error(data.error ?? "Bulk jobs could not be loaded.");
      }
      setJobs(data.jobs);
      if (typeof data.queueConfigured === "boolean") setQueueReady(data.queueConfigured);
    } catch (error) {
      setActionError(error instanceof Error ? error.message : "Bulk jobs could not be loaded.");
    } finally {
      setRefreshing(false);
    }
  }

  async function syncErp() {
    if (syncingErp) return;
    setSyncingErp(true);
    setActionError("");
    setNotice("");
    try {
      const response = await fetch("/api/bulk/erp-sync", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({}),
      });
      const data = (await response.json()) as {
        synced?: number;
        changed?: number;
        matched?: number;
        notFound?: number;
        missingPrintDescription?: number;
        conflicts?: number;
        error?: string;
      };
      if (!response.ok) {
        throw new Error(data.error ?? "The ERP product details could not be synced.");
      }
      setNotice(
        `ERP product details synced for ${data.synced ?? 0} product${data.synced === 1 ? "" : "s"}: ${data.matched ?? 0} matched, ${data.notFound ?? 0} not found, ${data.missingPrintDescription ?? 0} missing print description, ${data.conflicts ?? 0} conflicts${data.changed ? `, ${data.changed} changed since generation` : ""}. Existing generated images were not regenerated.`,
      );
      await refresh();
      await loadFolders();
    } catch (error) {
      setActionError(
        error instanceof Error ? error.message : "The ERP product details could not be synced.",
      );
    } finally {
      setSyncingErp(false);
    }
  }

  async function createJob() {
    if (creating) return;
    if (!queueReady) {
      setActionError("Connect Redis first. Set REDIS_URL and start the worker with npm run worker.");
      return;
    }
    if (!products.length) {
      setActionError("Add at least one product photo.");
      return;
    }
    if (!template) {
      setActionError("Choose a prompt template.");
      return;
    }
    setCreating(true);
    setActionError("");
    setNotice("");
    try {
      const response = await fetch("/api/bulk", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          requestId: newRequestId(),
          provider,
          name: jobName.trim() || "Product catalog",
          templateId: template.id,
          category,
          subjectId,
          backgroundId: background.id,
          poseId: pose.id,
          lighting: lightingOption.id,
          quality,
          aspectRatio: aspect,
          count,
          customInstructions,
          attributes: {},
          outfitType,
          styleReferenceUrl: styleUrl.trim(),
          items: products.map((product) => ({
            label: product.label.trim() || "Product",
            productImages: [product.url],
            fabricImages: [],
          })),
        }),
      });
      const data = (await response.json()) as { job?: BulkJobRecord; error?: string };
      if (!response.ok || !data.job) {
        if (data.job) {
          const failedJob = data.job;
          setJobs((previous) => [failedJob, ...previous.filter((job) => job.id !== failedJob.id)]);
        }
        setActionError(data.error ?? "The bulk job could not be created.");
        return;
      }
      const created = data.job;
      setJobs((previous) => [created, ...previous.filter((job) => job.id !== created.id)]);
      setNotice(
        `Queued ${created.totalItems} product${created.totalItems === 1 ? "" : "s"}. The worker processes them one by one. You can leave this page; the job keeps running.`,
      );
      setProducts([]);
    } catch {
      setActionError(
        "The server connection failed. Check the server log before you try again, so you do not pay twice.",
      );
    } finally {
      setCreating(false);
    }
  }

  function toggleFolder(folder: string) {
    setSelectedFolders((previous) =>
      previous.includes(folder) ? previous.filter((name) => name !== folder) : [...previous, folder],
    );
  }

  async function startAutomation() {
    if (startingAutomation) return;
    if (!queueReady) {
      setAutomationError("Connect Redis first. Set REDIS_URL and start the worker with npm run worker.");
      return;
    }
    if (!r2Configured) {
      setAutomationError("Cloudflare R2 is not configured on the server.");
      return;
    }
    if (erpUnavailable) {
      setAutomationError(
        erpStatus?.message ??
          "The Woven Essence ERP database is unavailable. ERP-dependent processing is paused until the connection is restored.",
      );
      return;
    }
    if (selectedFolders.length === 0) {
      setAutomationError("Select at least one Cloudflare R2 folder to process.");
      return;
    }
    if (plannedCount === 0) {
      setAutomationError(
        skipGenerated
          ? "No products are left to process in the selected folders. Everything was already processed or the folders contain no product images."
          : "No product images were found in the selected folders.",
      );
      return;
    }
    const budget = Number(maxBudgetUsd);
    if (automationMode === "analyze_generate" && (!Number.isFinite(budget) || budget <= 0)) {
      setAutomationError("Enter a maximum generation budget greater than 0.");
      return;
    }
    if (automationMode === "analyze_generate") {
      const estimatedTotal = automationPerImageUsd * plannedCount;
      const confirmed = window.confirm(
        `Start paid catalog generation for up to ${plannedCount} product(s)?\n\nEstimated cost: ${formatUsd(estimatedTotal)}\nMaximum generation budget: ${formatUsd(budget)}\n${allowMissingErpFallback ? "AI-only fallback classification is enabled for products with missing ERP data.\n" : ""}\nOnly the selected R2 folders (${selectedFolders.join(", ")}) will be processed. Original R2 images are never changed.`,
      );
      if (!confirmed) return;
    }
    setStartingAutomation(true);
    setAutomationError("");
    setNotice("");
    try {
      const response = await fetch("/api/bulk/automation", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          requestId: newRequestId(),
          provider,
          name: automationName.trim() || "R2 catalog automation",
          folders: selectedFolders,
          presentation: automationPresentation,
          productLimit: automationProductLimit,
          quality: automationQuality,
          processingMode: automationMode,
          skipGenerated,
          allowMissingErpFallback,
          maxBudgetUsd: Number.isFinite(budget) ? budget : 0,
        }),
      });
      const data = (await response.json()) as { job?: BulkJobRecord; error?: string };
      if (!response.ok || !data.job) {
        setAutomationError(data.error ?? "The automation job could not be created.");
        return;
      }
      const created = data.job;
      setJobs((previous) => [created, ...previous.filter((job) => job.id !== created.id)]);
      setNotice(
        automationMode === "analyze_generate"
          ? `Queued ${created.totalItems} product${created.totalItems === 1 ? "" : "s"} from ${selectedFolders.join(", ")}. The worker analyzes, generates and checks each product in folder-wise output folders.`
          : `Queued ${created.totalItems} product${created.totalItems === 1 ? "" : "s"} from ${selectedFolders.join(", ")} for analysis only. No paid image generation will run.`,
      );
      setFolderModalOpen(false);
      setFolderStep("folders");
      setSelectedFolders([]);
      setPreviewFolder(null);
      void loadFolders();
    } catch {
      setAutomationError(
        "The server connection failed. Check the server log before you try again, so you do not pay twice.",
      );
    } finally {
      setStartingAutomation(false);
    }
  }

  function openDescriptionEditor(job: BulkJobRecord, item: BulkItem) {
    setDescriptionTarget({ jobId: job.id, item });
    setDescriptionText(item.manualDescription ?? "");
    setDescriptionError("");
  }

  async function saveDescription() {
    if (!descriptionTarget || savingDescription) return;
    setSavingDescription(true);
    setDescriptionError("");
    try {
      const response = await fetch(`/api/bulk/${descriptionTarget.jobId}`, {
        method: "PATCH",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          itemId: descriptionTarget.item.id,
          manualDescription: descriptionText.trim(),
        }),
      });
      const data = (await response.json()) as { job?: BulkJobRecord; error?: string };
      if (!response.ok || !data.job) {
        throw new Error(data.error ?? "The product description could not be saved.");
      }
      const updated = data.job;
      setJobs((previous) => previous.map((job) => (job.id === updated.id ? updated : job)));
      const label = descriptionTarget.item.label;
      const trimmed = descriptionText.trim();
      const savedItem = updated.items.find((entry) => entry.id === descriptionTarget.item.id);
      setDescriptionTarget(null);
      setNotice(
        trimmed
          ? savedItem?.status === "needs_review"
            ? `Manual description saved for ${label}. Run the automation again for this folder to generate this product.`
            : `Manual description saved for ${label}.`
          : `Manual description cleared for ${label}.`,
      );
      void loadFolders();
    } catch (error) {
      setDescriptionError(
        error instanceof Error ? error.message : "The product description could not be saved.",
      );
    } finally {
      setSavingDescription(false);
    }
  }

  function applyUpdatedJob(updated: BulkJobRecord) {
    setJobs((previous) => previous.map((job) => (job.id === updated.id ? updated : job)));
  }

  const applyJobs = useCallback((updated: BulkJobRecord[]) => {
    setJobs((previous) => {
      const merged = new Map(previous.map((job) => [job.id, job]));
      updated.forEach((job) => merged.set(job.id, job));
      return Array.from(merged.values()).sort((a, b) =>
        a.createdAt < b.createdAt ? 1 : a.createdAt > b.createdAt ? -1 : 0,
      );
    });
  }, []);

  function selectSource(next: SourceMode) {
    setSourceMode(next);
    setActionError("");
    setNotice("");
    if (next === "r2") {
      setFolderStep("folders");
      setFolderModalOpen(true);
      void loadFolders();
    }
  }

  async function handleControl(jobId: string, payload: ControlPayload) {
    if (busyJobId) return;
    setBusyJobId(jobId);
    setActionError("");
    setNotice("");
    try {
      const response = await fetch(`/api/bulk/${jobId}/control`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(payload),
      });
      const data = (await response.json()) as {
        job?: BulkJobRecord;
        message?: string;
        note?: string;
        error?: string;
      };
      if (data.job) applyUpdatedJob(data.job);
      if (!response.ok) {
        throw new Error(data.error ?? "The batch control could not be applied.");
      }
      const text = [data.message, data.note].filter(Boolean).join(" ");
      if (text) {
        setNotice(text);
      } else if (payload.action === "stop") {
        setNotice(
          "Generation has been stopped. Your completed images and remaining queue have been saved. You can review, regenerate or resume whenever you want.",
        );
      }
    } catch (error) {
      setActionError(
        error instanceof Error ? error.message : "The batch control could not be applied.",
      );
    } finally {
      setBusyJobId(null);
    }
  }

  async function handleReview(jobId: string, payload: ReviewPayload) {
    if (busyJobId) return;
    setBusyJobId(jobId);
    setActionError("");
    setNotice("");
    try {
      const response = await fetch(`/api/bulk/${jobId}/review`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(payload),
      });
      const data = (await response.json()) as {
        job?: BulkJobRecord;
        message?: string;
        error?: string;
      };
      if (data.job) applyUpdatedJob(data.job);
      if (!response.ok) {
        throw new Error(data.error ?? "The review action could not be applied.");
      }
      if (data.message) setNotice(data.message);
    } catch (error) {
      setActionError(
        error instanceof Error ? error.message : "The review action could not be applied.",
      );
    } finally {
      setBusyJobId(null);
    }
  }

  async function handleUpload(jobId: string) {
    if (busyJobId) return;
    setBusyJobId(jobId);
    setActionError("");
    setNotice("");
    try {
      const response = await fetch(`/api/bulk/${jobId}/upload`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({}),
      });
      const data = (await response.json()) as {
        job?: BulkJobRecord;
        message?: string;
        error?: string;
      };
      if (data.job) applyUpdatedJob(data.job);
      if (!response.ok) {
        throw new Error(data.error ?? "The approved images could not be uploaded.");
      }
      if (data.message) setNotice(data.message);
    } catch (error) {
      setActionError(
        error instanceof Error ? error.message : "The approved images could not be uploaded.",
      );
    } finally {
      setBusyJobId(null);
    }
  }

  return (
    <div>
      <PageHeader
        eyebrow="Bulk catalog"
        title="Queue many products. Download one ZIP."
        description="Add product photos, choose one look for all of them, and let the background worker generate the catalog one product at a time. When products are ready, download all images as one ZIP file."
        actions={
          <>
            <Button
              size="sm"
              variant="default"
              onClick={() => {
                setFolderModalOpen(true);
                setFolderStep("folders");
                void loadFolders();
              }}
              className="gap-1.5"
            >
              <FolderOpen className="h-3.5 w-3.5" />
              R2 folders
            </Button>
            <Badge variant={queueReady ? "success" : "warning"}>
              {queueReady ? "Queue connected" : "Queue not set up"}
            </Badge>
            <Badge
              variant={erpStatus ? (erpStatus.available ? "success" : "danger") : "default"}
            >
              {erpStatus
                ? erpStatus.available
                  ? `ERP connected${erpStatus.printDescriptionField ? ` · ${erpStatus.printDescriptionField}` : ""}`
                  : "ERP unavailable"
                : "ERP not checked"}
            </Badge>
            <Button
              size="sm"
              variant="outline"
              onClick={() => void syncErp()}
              disabled={syncingErp}
              className="gap-1.5"
            >
              {syncingErp ? <Spinner className="h-3 w-3" /> : <Database className="h-3.5 w-3.5" />}
              Sync ERP Product Details
            </Button>
            <Button
              size="sm"
              variant="outline"
              onClick={() => void refresh()}
              disabled={refreshing}
              className="gap-1.5"
            >
              {refreshing ? <Spinner className="h-3 w-3" /> : <RefreshCw className="h-3.5 w-3.5" />}
              Refresh
            </Button>
          </>
        }
      />

      {!queueReady ? (
        <Card className="mb-5 border-amber-500/40 bg-amber-500/5 p-4">
          <div className="flex items-start gap-3">
            <AlertCircle className="mt-0.5 h-4 w-4 shrink-0 text-amber-600 dark:text-amber-400" />
            <div className="text-xs leading-relaxed text-[var(--muted)]">
              <p className="text-sm font-medium text-[var(--ink)]">Connect Redis to use the bulk queue.</p>
              <p className="mt-1">
                Bulk jobs run in a background worker with BullMQ. Add{" "}
                <code className="rounded bg-[var(--surface-2)] px-1 py-0.5 text-[11px]">
                  REDIS_URL=redis://localhost:6379
                </code>{" "}
                to <code className="rounded bg-[var(--surface-2)] px-1 py-0.5 text-[11px]">.env</code>,
                restart the app, then start the worker in a second terminal with{" "}
                <code className="rounded bg-[var(--surface-2)] px-1 py-0.5 text-[11px]">npm run worker</code>.
              </p>
            </div>
          </div>
        </Card>
      ) : null}

      {erpUnavailable ? (
        <Card className="mb-5 border-red-500/40 bg-red-500/5 p-4">
          <div className="flex items-start gap-3">
            <AlertCircle className="mt-0.5 h-4 w-4 shrink-0 text-[var(--danger)]" />
            <div className="text-xs leading-relaxed text-[var(--muted)]">
              <p className="text-sm font-medium text-[var(--ink)]">
                Woven Essence ERP database unavailable.
              </p>
              <p className="mt-1">
                {erpStatus?.message ??
                  "The Woven Essence ERP database could not be reached. ERP-dependent processing is paused until the connection is restored before any paid generation runs."}
              </p>
            </div>
          </div>
        </Card>
      ) : null}

      {actionError ? (
        <div className="mb-4 flex items-start gap-2 rounded-xl bg-[var(--danger)]/10 px-4 py-3 text-xs text-[var(--danger)]">
          <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" />
          {actionError}
        </div>
      ) : null}
      {notice ? (
        <div className="mb-4 rounded-xl bg-emerald-500/10 px-4 py-3 text-xs text-emerald-700 dark:text-emerald-300">
          {notice}
        </div>
      ) : null}

      {/* Catalog source selection */}
      <section className="mb-5">
        <p className="mb-2 text-[10px] font-semibold uppercase tracking-[0.18em] text-[var(--muted)]">
          Bulk catalog source
        </p>
        <div className="grid gap-3 sm:grid-cols-3">
          {SOURCE_OPTIONS.map((option) => {
            const active = sourceMode === option.id;
            const Icon =
              option.id === "manual" ? ImagePlus : option.id === "r2" ? FolderOpen : FileSpreadsheet;
            return (
              <button
                key={option.id}
                type="button"
                aria-pressed={active}
                onClick={() => selectSource(option.id)}
                className={cn(
                  "rounded-2xl border px-4 py-3 text-left transition",
                  active
                    ? "border-[var(--accent)] bg-[var(--accent-soft)]/40"
                    : "border-[var(--border)] bg-[var(--surface)] hover:border-[var(--border-strong)]",
                )}
              >
                <span className="flex items-center gap-2 text-sm font-semibold text-[var(--ink)]">
                  <Icon className="h-4 w-4 text-[var(--accent)]" />
                  {option.label}
                </span>
                <span className="mt-1 block text-[10px] leading-relaxed text-[var(--muted-2)]">
                  {option.description}
                </span>
              </button>
            );
          })}
        </div>
      </section>

      {sourceMode === "excel" ? (
        <ExcelBarcodeImport
          templates={enabledTemplates}
          settings={settings}
          customModels={customModels}
          provider={provider}
          onSelectProvider={recheckProvider}
          onRetryConnection={() => recheckProvider()}
          serverImageModel={serverImageModel}
          serverGeminiModel={serverGeminiModel}
          connectionState={connectionState}
          connectionMessage={connectionMessage}
          queueReady={queueReady}
          erpStatus={erpStatus}
          onJobsUpdated={applyJobs}
        />
      ) : sourceMode === "r2" ? (
        <Card className="p-5">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <p className="text-sm font-semibold text-[var(--ink)]">
                Cloudflare R2 folder automation
              </p>
              <p className="mt-1 max-w-xl text-xs leading-relaxed text-[var(--muted)]">
                Folders are read live from the images/ prefix of your Cloudflare R2 bucket.
                Select the folders to process, confirm the presentation and processing mode, then
                start the background batch. Original R2 images are never modified or deleted.
              </p>
              <p className="mt-1.5 text-[11px] text-[var(--muted-2)]">
                {selectedFolders.length} folder{selectedFolders.length === 1 ? "" : "s"} selected ·{" "}
                {selectedProductCount} identified product{selectedProductCount === 1 ? "" : "s"} ·{" "}
                {plannedCount} planned
              </p>
            </div>
            <Button
              size="sm"
              onClick={() => {
                setFolderStep("folders");
                setFolderModalOpen(true);
                void loadFolders();
              }}
              className="gap-1.5"
            >
              <FolderOpen className="h-3.5 w-3.5" />
              Choose R2 folders
            </Button>
          </div>
        </Card>
      ) : (
      <div className="grid gap-5 xl:grid-cols-[1.05fr_1fr]">
        {/* Products */}
        <Card className="min-w-0 overflow-hidden">
          <div className="flex items-center justify-between gap-2 border-b border-[var(--border)] px-4 py-3">
            <div className="flex items-center gap-2">
              <span className="flex h-7 w-7 items-center justify-center rounded-lg bg-[var(--surface-2)] text-[var(--accent)]">
                <ImagePlus className="h-3.5 w-3.5" />
              </span>
              <p className="text-sm font-medium text-[var(--ink)]">Products</p>
            </div>
            <span className="text-[10px] text-[var(--muted-2)]">
              {products.length} of {maxItems}
            </span>
          </div>
          <div className="border-b border-[var(--border)] px-4 py-4">
            <input
              ref={fileInputRef}
              type="file"
              accept="image/jpeg,image/png,image/webp"
              multiple
              className="hidden"
              onChange={(event) => {
                void handleFiles(Array.from(event.target.files ?? []));
                event.currentTarget.value = "";
              }}
            />
            <button
              type="button"
              onClick={() => fileInputRef.current?.click()}
              disabled={uploading > 0 || products.length >= maxItems}
              className="flex w-full flex-col items-center justify-center gap-1.5 rounded-2xl border border-dashed border-[var(--border-strong)] bg-[var(--surface-2)]/40 py-8 text-center transition hover:border-[var(--accent)] hover:bg-[var(--accent-soft)]/40 disabled:cursor-not-allowed disabled:opacity-60"
            >
              {uploading > 0 ? (
                <Spinner className="h-5 w-5 text-[var(--accent)]" />
              ) : (
                <ImagePlus className="h-5 w-5 text-[var(--accent)]" />
              )}
              <span className="text-xs font-medium text-[var(--ink)]">
                {uploading > 0
                  ? `Uploading ${uploading} file${uploading === 1 ? "" : "s"}…`
                  : products.length >= maxItems
                    ? "Job is full"
                    : "Add product photos"}
              </span>
              <span className="max-w-sm text-[10px] leading-relaxed text-[var(--muted-2)]">
                JPG, PNG or WebP, up to {MAX_FILE_MB} MB each. One photo per product, up to {maxItems}{" "}
                products in one job.
              </span>
            </button>
            {uploadError ? (
              <p className="mt-2 flex items-start gap-1.5 text-[11px] text-[var(--danger)]">
                <AlertCircle className="mt-0.5 h-3.5 w-3.5 shrink-0" />
                {uploadError}
              </p>
            ) : null}
          </div>
          <div className="px-4 py-4">
            {products.length === 0 ? (
              <p className="rounded-xl bg-[var(--surface-2)] px-3 py-5 text-center text-[11px] leading-relaxed text-[var(--muted-2)]">
                No products yet. Add photos of the sarees or garments you want to turn into catalog
                images. Each photo becomes one product in the job.
              </p>
            ) : (
              <div className="grid gap-2 sm:grid-cols-2">
                {products.map((product, index) => (
                  <div
                    key={product.key}
                    className="flex items-center gap-2.5 rounded-xl border border-[var(--border)] p-2"
                  >
                    <img
                      src={product.url}
                      alt={`Product ${index + 1}`}
                      className="h-14 w-11 shrink-0 rounded-lg object-cover"
                    />
                    <div className="min-w-0 flex-1">
                      <p className="text-[9px] font-semibold uppercase tracking-[0.14em] text-[var(--muted-2)]">
                        Product {index + 1}
                      </p>
                      <Input
                        value={product.label}
                        maxLength={120}
                        aria-label={`Product ${index + 1} label`}
                        placeholder="Product name"
                        onChange={(event) =>
                          setProducts((previous) =>
                            previous.map((item) =>
                              item.key === product.key ? { ...item, label: event.target.value } : item,
                            ),
                          )
                        }
                        className="mt-1 h-7 px-2 text-[11px]"
                      />
                    </div>
                    <button
                      type="button"
                      aria-label={`Remove product ${index + 1}`}
                      disabled={uploading > 0 || creating}
                      onClick={() =>
                        setProducts((previous) => previous.filter((item) => item.key !== product.key))
                      }
                      className="flex h-7 w-7 shrink-0 items-center justify-center rounded-full text-[var(--muted-2)] transition hover:bg-[var(--surface-2)] hover:text-[var(--danger)] disabled:opacity-40"
                    >
                      <X className="h-3.5 w-3.5" />
                    </button>
                  </div>
                ))}
              </div>
            )}
          </div>
        </Card>

        {/* Shared settings */}
        <Card className="min-w-0 overflow-hidden">
          <div className="flex items-center justify-between gap-2 border-b border-[var(--border)] px-4 py-3">
            <div className="flex items-center gap-2">
              <span className="flex h-7 w-7 items-center justify-center rounded-lg bg-[var(--surface-2)] text-[var(--accent)]">
                <Layers className="h-3.5 w-3.5" />
              </span>
              <p className="text-sm font-medium text-[var(--ink)]">One look for every product</p>
            </div>
            <span className="text-[10px] text-[var(--muted-2)]">Shared settings</span>
          </div>

          <div className="space-y-4 px-4 py-4">
            <Field label="Job name">
              <Input
                value={jobName}
                maxLength={100}
                onChange={(event) => setJobName(event.target.value)}
                placeholder="Festive saree catalog"
              />
            </Field>

            <div className="grid gap-3 sm:grid-cols-2">
              <Field label="Prompt template">
                <Select
                  value={template?.id ?? ""}
                  onChange={(event) => setTemplateId(event.target.value)}
                >
                  {enabledTemplates.map((item) => (
                    <option key={item.id} value={item.id}>
                      {item.name}
                    </option>
                  ))}
                </Select>
              </Field>
              <Field label="Garment category">
                <Select value={category} onChange={(event) => setCategory(event.target.value)}>
                  {GARMENT_CATEGORIES.map((item) => (
                    <option key={item.id} value={item.id}>
                      {item.name}
                    </option>
                  ))}
                </Select>
              </Field>
            </div>
            {template ? (
              <p className="rounded-lg bg-[var(--surface-2)] px-2.5 py-2 text-[10px] leading-relaxed text-[var(--muted)]">
                {template.description}
              </p>
            ) : null}

            <Field label="Model or mannequin">
              <Select value={subjectId} onChange={(event) => setSubjectId(event.target.value)}>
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
            {subject?.referenceImage ? (
              <div className="flex items-center gap-2.5 rounded-xl border border-[var(--border)] bg-[var(--surface-2)]/60 p-2">
                <img
                  src={subject.referenceImage}
                  alt={`${subject.name} model reference`}
                  className="h-16 w-12 shrink-0 rounded-lg object-cover object-top"
                />
                <p className="text-[10px] leading-relaxed text-[var(--muted)]">
                  <span className="font-medium text-[var(--ink)]">Model reference included.</span> Face,
                  hair and build come from this {subject.name} reference image for every product. Your
                  product replaces the clothing in it.
                </p>
              </div>
            ) : subject ? (
              <p className="text-[10px] text-[var(--muted-2)]">{subject.description}</p>
            ) : null}

            <div className="grid gap-3 sm:grid-cols-2">
              <Field label="Background">
                <Select value={background.id} onChange={(event) => setBackgroundId(event.target.value)}>
                  {BACKGROUNDS.map((item) => (
                    <option key={item.id} value={item.id}>
                      {item.name}
                    </option>
                  ))}
                </Select>
              </Field>
              <Field label="Pose and camera">
                <Select value={pose.id} onChange={(event) => setPoseId(event.target.value)}>
                  {POSES.map((item) => (
                    <option key={item.id} value={item.id}>
                      {item.name}
                    </option>
                  ))}
                </Select>
              </Field>
              <Field label="Lighting">
                <Select value={lightingOption.id} onChange={(event) => setLighting(event.target.value)}>
                  {LIGHTING_OPTIONS.map((item) => (
                    <option key={item.id} value={item.id}>
                      {item.name}
                    </option>
                  ))}
                </Select>
              </Field>
              {template?.id === "fabric-to-outfit" ? (
                <Field label="Outfit type">
                  <Select value={outfitType} onChange={(event) => setOutfitType(event.target.value)}>
                    {OUTFIT_TYPES.map((item) => (
                      <option key={item} value={item}>
                        {item}
                      </option>
                    ))}
                  </Select>
                </Field>
              ) : null}
            </div>

            <div className="grid gap-3 sm:grid-cols-3">
              <Field label="Quality">
                <Select
                  value={quality}
                  onChange={(event) => setQuality(event.target.value as "low" | "medium" | "high")}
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
              <Field label="Images per product">
                <Select value={String(count)} onChange={(event) => setCount(Number(event.target.value))}>
                  {[1, 2, 3, 4].map((value) => (
                    <option key={value} value={value}>
                      {value}
                    </option>
                  ))}
                </Select>
              </Field>
            </div>

            <Field
              label="Style reference URL"
              hint="Controls the set, camera and light, never the garment. Leave empty to generate without a style reference."
            >
              <Input
                value={styleUrl}
                onChange={(event) => setStyleUrl(event.target.value)}
                placeholder="https://..."
              />
            </Field>

            <Field label="Extra instructions (optional)">
              <Textarea
                value={customInstructions}
                maxLength={2000}
                onChange={(event) => setCustomInstructions(event.target.value)}
                className="min-h-[70px] text-xs"
                placeholder="Example: keep the pallu fully visible on the left shoulder."
              />
            </Field>

            <AiProviderPicker
              provider={provider}
              onSelect={recheckProvider}
              onRetry={() => recheckProvider()}
              serverImageModel={serverImageModel}
              serverGeminiModel={serverGeminiModel}
              connectionState={connectionState}
              connectionMessage={connectionMessage}
            />

            <div className="rounded-2xl border border-[var(--border)] bg-[var(--surface-2)]/50 p-4">
              <div className="flex items-start justify-between gap-3">
                <div>
                  <p className="text-[10px] font-semibold uppercase tracking-[0.18em] text-[var(--muted)]">
                    Estimated cost
                  </p>
                  <p className="font-display mt-1 text-2xl text-[var(--ink)]">
                    {formatUsd(totalEstimateUsd)}{" "}
                    <span className="text-sm text-[var(--muted)]">
                      ≈ {formatInr(totalEstimateUsd * settings.usdToInr)}
                    </span>
                  </p>
                  <p className="mt-1 text-[10px] leading-relaxed text-[var(--muted-2)]">
                    {formatUsd(perProductEstimate.breakdown.totalUsd)} per product × {products.length}{" "}
                    product{products.length === 1 ? "" : "s"} · {count} image{count === 1 ? "" : "s"}{" "}
                    per product · {qualityOption.label} quality · {aspectOption.label} ·{" "}
                    {imageModelLabel(activeModel)}. This is an estimate only. The final cost comes from
                    the token usage {provider === "gemini" ? "Gemini" : "OpenAI"} returns after each
                    product.
                  </p>
                </div>
                <Button
                  size="sm"
                  variant="outline"
                  className="h-8 shrink-0 gap-1.5 px-2.5 text-[10px]"
                  onClick={() => setPromptOpen(true)}
                >
                  <FileText className="h-3 w-3" />
                  View prompt
                </Button>
              </div>
              <Button
                size="sm"
                onClick={() => void createJob()}
                disabled={
                  creating ||
                  uploading > 0 ||
                  products.length === 0 ||
                  !queueReady ||
                  connectionState === "error"
                }
                className="mt-3 w-full gap-1.5"
              >
                {creating ? <Spinner className="h-3.5 w-3.5" /> : <Play className="h-3.5 w-3.5" />}
                {creating
                  ? "Queueing…"
                  : `Queue ${products.length} product${products.length === 1 ? "" : "s"}`}
              </Button>
              {connectionState === "error" ? (
                <p className="mt-2 text-center text-[10px] leading-relaxed text-[var(--danger)]">
                  {connectionMessage} Fix the connection above or pick the other provider before
                  queueing.
                </p>
              ) : null}
              <p className="mt-2 text-center text-[10px] leading-relaxed text-[var(--muted-2)]">
                Products are generated one at a time in the background. The daily and monthly spending
                limits still apply. Jobs stay queued until the worker is running.
              </p>
            </div>
          </div>
        </Card>
      </div>
      )}

      {/* Jobs */}
      <section className="mt-8">
        <div className="mb-4 flex flex-wrap items-end justify-between gap-3">
          <div>
            <p className="text-[10px] font-semibold uppercase tracking-[0.2em] text-[var(--accent)]">
              Background queue
            </p>
            <h2 className="font-display mt-1 text-2xl text-[var(--ink)]">Bulk jobs</h2>
          </div>
          <p className="text-[10px] text-[var(--muted-2)]">
            {polling ? "Updating every few seconds…" : "Every image needs a human review before publishing."}
          </p>
        </div>

        {jobs.length === 0 ? (
          <Card className="flex flex-col items-center justify-center px-6 py-12 text-center">
            <span className="flex h-12 w-12 items-center justify-center rounded-full bg-[var(--accent-soft)] text-[var(--accent-strong)]">
              <Layers className="h-5 w-5" />
            </span>
            <p className="font-display mt-3 text-xl text-[var(--ink)]">No bulk jobs yet.</p>
            <p className="mt-1 max-w-sm text-xs leading-relaxed text-[var(--muted)]">
              Add product photos above and queue your first catalog job. When products finish, download
              all images as one ZIP file.
            </p>
          </Card>
        ) : (
          <div className="space-y-4">
            {jobs.map((job) => {
              const counters = jobCounters(job);
              const percent =
                counters.total > 0 ? Math.round((counters.completed / counters.total) * 100) : 0;
              const presentationLabel = job.automation
                ? (CATALOG_PRESENTATION_OPTIONS.find(
                    (option) => option.id === job.automation?.presentation,
                  )?.label ?? job.automation.presentation)
                : "";
              const modeLabel = job.automation
                ? (CATALOG_PROCESSING_MODE_OPTIONS.find(
                    (option) => option.id === job.automation?.processingMode,
                  )?.label ?? job.automation.processingMode)
                : "";
              return (
                <Card key={job.id} className="overflow-hidden">
                  <div className="flex flex-wrap items-start justify-between gap-3 border-b border-[var(--border)] px-5 py-4">
                    <div className="min-w-0">
                      <div className="flex flex-wrap items-center gap-2">
                        <h3 className="text-sm font-semibold text-[var(--ink)]">{job.name}</h3>
                        <Badge variant={STATUS_VARIANT[job.status]}>
                          {bulkJobStatusLabel(job.status)}
                        </Badge>
                      </div>
                      <p className="mt-1 text-[11px] leading-relaxed text-[var(--muted)]">
                        {(job.input.provider ?? "openai") === "gemini" ? "Gemini" : "OpenAI"} ·{" "}
                        {job.templateName} · {job.settings.subjectName ?? job.input.subjectId} ·{" "}
                        {job.settings.qualityLabel} quality · {job.settings.count} image
                        {job.settings.count === 1 ? "" : "s"} per product · {formatDateTime(job.createdAt)}
                      </p>
                      {job.automation ? (
                        <p className="mt-1 text-[11px] leading-relaxed text-[var(--muted)]">
                          R2 folders: {job.automation.folders.join(", ")} · {presentationLabel} ·{" "}
                          {modeLabel} · {job.automation.totalSourceImages} source image
                          {job.automation.totalSourceImages === 1 ? "" : "s"} · budget{" "}
                          {formatUsd(job.automation.maxBudgetUsd)}
                          {job.automation.allowMissingErpFallback ? " · ERP fallback approved" : ""}
                        </p>
                      ) : null}
                    </div>
                    {counters.approved > 0 ? (
                      <a
                        href={`/api/bulk/${job.id}/zip`}
                        download
                        className={cn(buttonVariants({ size: "sm" }), "h-8 shrink-0 gap-1.5 px-3 text-[11px]")}
                      >
                        <Download className="h-3.5 w-3.5" />
                        Download Approved ZIP ({counters.approved})
                      </a>
                    ) : null}
                  </div>

                  <div className="px-5 py-4">
                    <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] text-[var(--muted)]">
                      <span>
                        {job.completedItems} of {job.totalItems} product
                        {job.totalItems === 1 ? "" : "s"}{" "}
                        {job.automation?.processingMode === "analyze_only" ? "analyzed" : "ready"}
                        {(job.skippedItems ?? 0) > 0 ? ` · ${job.skippedItems} skipped` : ""}
                        {(job.needsReviewItems ?? 0) > 0
                          ? ` · ${job.needsReviewItems} needs review`
                          : ""}
                        {job.failedItems > 0 ? ` · ${job.failedItems} failed` : ""}
                      </span>
                      <span>
                        {formatUsd(job.costUsd)} actual · {formatUsd(job.estimatedCostUsd)} estimated
                      </span>
                    </div>
                    <div className="mt-2 h-1.5 overflow-hidden rounded-full bg-[var(--surface-2)]">
                      <div
                        className={cn(
                          "h-full rounded-full transition-all duration-500",
                          job.status === "failed" ? "bg-[var(--danger)]" : "bg-[var(--accent)]",
                        )}
                        style={{ width: `${percent}%` }}
                      />
                    </div>

                    {job.error ? (
                      <p className="mt-3 rounded-lg bg-[var(--danger)]/10 px-3 py-2 text-[11px] leading-relaxed text-[var(--danger)]">
                        {job.error}
                      </p>
                    ) : null}
                    {job.status === "queued" ? (
                      <p className="mt-3 flex items-start gap-1.5 text-[10px] leading-relaxed text-[var(--muted-2)]">
                        <Clock className="mt-0.5 h-3 w-3 shrink-0" />
                        Waiting for the worker. Start it in a second terminal with{" "}
                        <code className="rounded bg-[var(--surface-2)] px-1">npm run worker</code>.
                      </p>
                    ) : null}

                    <JobReviewBoard
                      job={job}
                      queueReady={queueReady}
                      busy={busyJobId === job.id}
                      onControl={handleControl}
                      onReview={handleReview}
                      onUpload={handleUpload}
                    />

                    {job.automation ? (
                      <div className="mt-3">
                        <AutomationItemsTable job={job} onEditDescription={openDescriptionEditor} />
                      </div>
                    ) : (
                    <div className="mt-3 grid gap-1.5 sm:grid-cols-2">
                      {job.items.map((item) => (
                        <div
                          key={item.id}
                          className="flex items-center gap-2.5 rounded-xl border border-[var(--border)] px-2.5 py-2"
                        >
                          <img
                            src={item.productImages[0]}
                            alt=""
                            className="h-10 w-10 shrink-0 rounded-lg object-cover"
                          />
                          <div className="min-w-0 flex-1">
                            <p className="truncate text-[11px] font-medium text-[var(--ink)]">
                              {item.index + 1}. {item.label}
                            </p>
                            {item.error ? (
                              <p className="mt-0.5 line-clamp-2 text-[10px] leading-snug text-[var(--danger)]">
                                {item.error}
                              </p>
                            ) : item.status === "processing" && item.stage ? (
                              <p className="mt-0.5 truncate text-[10px] leading-snug text-[var(--accent-strong)]">
                                {item.stage}…
                              </p>
                            ) : (
                              <p className="mt-0.5 truncate text-[10px] capitalize text-[var(--muted-2)]">
                                {[
                                  item.sourceFolder,
                                  item.productKind ? PRODUCT_KIND_LABEL[item.productKind] : null,
                                  item.selectedTemplateName,
                                  item.fidelityCheck?.checked
                                    ? item.fidelityCheck.passed
                                      ? "Fidelity passed"
                                      : "Fidelity issue"
                                    : null,
                                  item.status,
                                ]
                                  .filter(Boolean)
                                  .join(" · ")}
                              </p>
                            )}
                          </div>
                          <ItemStatus item={item} />
                        </div>
                      ))}
                    </div>
                    )}
                  </div>
                </Card>
              );
            })}
          </div>
        )}
      </section>

      <Dialog
        open={folderModalOpen}
        onClose={() => setFolderModalOpen(false)}
        title={
          folderStep === "folders"
            ? "Which Cloudflare R2 folder do you want to process?"
            : "Configure catalog automation"
        }
        description={
          folderStep === "folders"
            ? "Folders are read live from the images/ prefix of your Cloudflare R2 bucket. Nothing is analyzed or generated until you confirm."
            : "Only the selected R2 folders are processed. Source images are never modified or deleted."
        }
        size="xl"
        footer={
          folderStep === "folders" ? (
            <>
              <Button size="sm" variant="outline" onClick={() => setFolderModalOpen(false)}>
                Cancel
              </Button>
              <Button
                size="sm"
                onClick={() => {
                  setAutomationError("");
                  setFolderStep("configure");
                }}
                disabled={foldersLoading || selectedFolders.length === 0 || erpUnavailable}
                className="gap-1.5"
              >
                Continue
                <ChevronRight className="h-3.5 w-3.5" />
              </Button>
            </>
          ) : (
            <>
              <Button
                size="sm"
                variant="outline"
                onClick={() => setFolderStep("folders")}
                disabled={startingAutomation}
                className="gap-1.5"
              >
                <ChevronLeft className="h-3.5 w-3.5" />
                Back
              </Button>
              <Button
                size="sm"
                onClick={() => void startAutomation()}
                disabled={
                  startingAutomation ||
                  selectedFolders.length === 0 ||
                  plannedCount === 0 ||
                  !queueReady ||
                  erpUnavailable
                }
                className="gap-1.5"
              >
                {startingAutomation ? (
                  <Spinner className="h-3.5 w-3.5" />
                ) : automationMode === "analyze_generate" ? (
                  <Play className="h-3.5 w-3.5" />
                ) : (
                  <Check className="h-3.5 w-3.5" />
                )}
                {startingAutomation
                  ? "Starting…"
                  : automationMode === "analyze_generate"
                    ? `Generate ${plannedCount} product${plannedCount === 1 ? "" : "s"}`
                    : `Analyze ${plannedCount} product${plannedCount === 1 ? "" : "s"}`}
              </Button>
            </>
          )
        }
      >
        {folderStep === "folders" ? (
          <div className="space-y-4">
            {!queueReady ? (
              <div className="flex items-start gap-2 rounded-xl bg-amber-500/10 px-4 py-3 text-xs leading-relaxed text-amber-700 dark:text-amber-300">
                <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" />
                Connect Redis first. Set REDIS_URL and start the worker with npm run worker before
                starting an automation.
              </div>
            ) : null}
            {erpUnavailable ? (
              <div className="flex items-start gap-2 rounded-xl bg-[var(--danger)]/10 px-4 py-3 text-xs leading-relaxed text-[var(--danger)]">
                <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" />
                <span>
                  {erpStatus?.message ??
                    "The Woven Essence ERP database is unavailable. ERP-dependent processing is paused until the connection is restored."}{" "}
                  Folder processing stays paused while the ERP lookup cannot run.
                </span>
              </div>
            ) : erpStatus?.available ? (
              <p className="rounded-xl bg-[var(--surface-2)] px-4 py-2.5 text-[10px] leading-relaxed text-[var(--muted)]">
                Woven Essence ERP connected (read-only). Barcode numbers are matched against{" "}
                <code className="rounded bg-[var(--surface)] px-1">
                  grooretailerp1.barcodeLabel
                </code>
                {erpStatus.printDescriptionField ? (
                  <>
                    {" "}
                    · Print Description field:{" "}
                    <code className="rounded bg-[var(--surface)] px-1">
                      {erpStatus.printDescriptionField}
                    </code>
                  </>
                ) : null}
                .
              </p>
            ) : null}
            {foldersLoading ? (
              <div className="flex items-center gap-2 rounded-xl bg-[var(--surface-2)] px-4 py-6 text-xs text-[var(--muted)]">
                <Spinner className="h-4 w-4 text-[var(--accent)]" />
                Loading folders from Cloudflare R2 (images/)…
              </div>
            ) : foldersError ? (
              <div className="flex items-start justify-between gap-3 rounded-xl bg-[var(--danger)]/10 px-4 py-3 text-xs text-[var(--danger)]">
                <span className="flex items-start gap-2">
                  <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" />
                  {foldersError}
                </span>
                <Button size="sm" variant="outline" onClick={() => void loadFolders()}>
                  Retry
                </Button>
              </div>
            ) : !r2Configured ? (
              <div className="rounded-xl bg-amber-500/10 px-4 py-3 text-xs leading-relaxed text-amber-700 dark:text-amber-300">
                {foldersMessage ||
                  "Cloudflare R2 is not configured on the server. Set the R2 bucket credentials and public URL, then restart the app and worker."}
              </div>
            ) : r2Folders.length === 0 ? (
              <p className="rounded-xl bg-[var(--surface-2)] px-4 py-6 text-center text-xs leading-relaxed text-[var(--muted-2)]">
                No folders with images were found under the images/ prefix of the Cloudflare R2
                bucket.
              </p>
            ) : (
              <>
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <p className="text-[11px] text-[var(--muted)]">
                    {selectedFolders.length} folder{selectedFolders.length === 1 ? "" : "s"}{" "}
                    selected · {selectedImageCount} image{selectedImageCount === 1 ? "" : "s"} ·{" "}
                    {selectedProductCount} product{selectedProductCount === 1 ? "" : "s"}
                    {selectedFolders.length === 0 ? " · nothing is selected by default" : ""}
                  </p>
                  <div className="flex flex-wrap items-center gap-1.5">
                    <Button
                      size="sm"
                      variant="outline"
                      className="h-7 px-2.5 text-[10px]"
                      onClick={() => setSelectedFolders(r2Folders.map((folder) => folder.folder))}
                    >
                      Select All
                    </Button>
                    <Button
                      size="sm"
                      variant="outline"
                      className="h-7 px-2.5 text-[10px]"
                      onClick={() => setSelectedFolders([])}
                    >
                      Deselect All
                    </Button>
                    <Button
                      size="sm"
                      variant="outline"
                      className="h-7 px-2.5 text-[10px]"
                      onClick={() => void loadFolders()}
                      disabled={foldersLoading}
                    >
                      Refresh
                    </Button>
                  </div>
                </div>

                <div className="grid gap-2 sm:grid-cols-2">
                  {r2Folders.map((folder) => {
                    const selected = selectedFolders.includes(folder.folder);
                    return (
                      <div
                        key={folder.folder}
                        className={cn(
                          "rounded-2xl border p-3 transition",
                          selected
                            ? "border-[var(--accent)] bg-[var(--accent-soft)]/40"
                            : "border-[var(--border)]",
                        )}
                      >
                        <div className="flex items-start justify-between gap-2">
                          <label className="flex min-w-0 flex-1 cursor-pointer items-start gap-2.5">
                            <input
                              type="checkbox"
                              checked={selected}
                              onChange={() => toggleFolder(folder.folder)}
                              className="mt-1 h-4 w-4 shrink-0 accent-[var(--accent)]"
                            />
                            <span className="min-w-0">
                              <span className="flex items-center gap-1.5 text-sm font-semibold text-[var(--ink)]">
                                <FolderOpen className="h-3.5 w-3.5 text-[var(--accent)]" />
                                {folder.folder}
                              </span>
                              <span className="mt-1 block text-[10px] leading-relaxed text-[var(--muted)]">
                                {folder.totalImages} image{folder.totalImages === 1 ? "" : "s"} ·{" "}
                                {folder.productCount} identified product
                                {folder.productCount === 1 ? "" : "s"}
                              </span>
                            </span>
                          </label>
                          <Button
                            size="sm"
                            variant="outline"
                            className="h-7 shrink-0 gap-1 px-2 text-[10px]"
                            onClick={() =>
                              setPreviewFolder((current) =>
                                current?.folder === folder.folder ? null : folder,
                              )
                            }
                          >
                            <Eye className="h-3 w-3" />
                            {previewFolder?.folder === folder.folder ? "Hide" : "Preview"}
                          </Button>
                        </div>
                        <div className="mt-2 flex flex-wrap gap-1.5 pl-6">
                          <Badge variant="success">Generated {folder.generatedCount}</Badge>
                          <Badge variant="accent">Analyzed {folder.analyzedCount}</Badge>
                          <Badge variant="default">Pending {folder.pendingCount}</Badge>
                          <Badge variant={folder.failedCount > 0 ? "danger" : "default"}>
                            Failed {folder.failedCount}
                          </Badge>
                          {(folder.needsReviewCount ?? 0) > 0 ? (
                            <Badge variant="warning">
                              Needs review {folder.needsReviewCount}
                            </Badge>
                          ) : null}
                        </div>
                      </div>
                    );
                  })}
                </div>

                {previewFolder ? (
                  <div className="rounded-2xl border border-[var(--border)] bg-[var(--surface-2)]/40 p-3">
                    <div className="flex items-center justify-between gap-2">
                      <p className="text-xs font-semibold text-[var(--ink)]">
                        Source images · {previewFolder.folder} ({previewFolder.totalImages} images,{" "}
                        {previewFolder.productCount} products)
                      </p>
                      <button
                        type="button"
                        aria-label="Close preview"
                        onClick={() => setPreviewFolder(null)}
                        className="rounded-md p-1 text-[var(--muted-2)] hover:bg-[var(--surface-2)]"
                      >
                        <X className="h-3.5 w-3.5" />
                      </button>
                    </div>
                    <R2LibraryTable
                      folder={previewFolder}
                      className="mt-2 max-h-72 overflow-auto rounded-xl border border-[var(--border)]"
                    />
                  </div>
                ) : null}
              </>
            )}
          </div>
        ) : (
          <div className="space-y-4">
            <div className="rounded-2xl border border-[var(--border)] bg-[var(--surface-2)]/50 p-3">
              <p className="text-[10px] font-semibold uppercase tracking-[0.16em] text-[var(--muted)]">
                Selected R2 folders
              </p>
              <div className="mt-1.5 flex flex-wrap gap-1.5">
                {selectedFolders.map((name) => (
                  <Badge key={name} variant="accent">
                    {name}
                  </Badge>
                ))}
              </div>
              <p className="mt-2 text-[10px] leading-relaxed text-[var(--muted)]">
                {selectedImageCount} source image{selectedImageCount === 1 ? "" : "s"} across{" "}
                {selectedProductCount} identified product{selectedProductCount === 1 ? "" : "s"}.{" "}
                {plannedCount} product{plannedCount === 1 ? "" : "s"} will be processed with the
                current settings
                {skippedByHistory > 0 ? ` (${skippedByHistory} skipped from history)` : ""}.
              </p>
            </div>

            {!queueReady ? (
              <div className="flex items-start gap-2 rounded-xl bg-amber-500/10 px-4 py-3 text-xs leading-relaxed text-amber-700 dark:text-amber-300">
                <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" />
                Connect Redis first. Set REDIS_URL and start the worker with npm run worker.
              </div>
            ) : null}
            {erpUnavailable ? (
              <div className="flex items-start gap-2 rounded-xl bg-[var(--danger)]/10 px-4 py-3 text-xs leading-relaxed text-[var(--danger)]">
                <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" />
                <span>
                  {erpStatus?.message ??
                    "The Woven Essence ERP database is unavailable. ERP-dependent processing is paused until the connection is restored."}
                </span>
              </div>
            ) : null}
            {automationError ? (
              <div className="flex items-start gap-2 rounded-xl bg-[var(--danger)]/10 px-4 py-3 text-xs leading-relaxed text-[var(--danger)]">
                <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" />
                {automationError}
              </div>
            ) : null}

            <Field label="Job name">
              <Input
                value={automationName}
                maxLength={100}
                onChange={(event) => setAutomationName(event.target.value)}
                placeholder="R2 catalog automation"
              />
            </Field>

            <AiProviderPicker
              provider={provider}
              onSelect={recheckProvider}
              onRetry={() => recheckProvider()}
              serverImageModel={serverImageModel}
              serverGeminiModel={serverGeminiModel}
              connectionState={connectionState}
              connectionMessage={connectionMessage}
            />
            <p className="-mt-1 text-[10px] leading-relaxed text-[var(--muted-2)]">
              Used for product analysis, fidelity checks and image generation for this batch. The
              selected provider and model are saved with the job.
            </p>

            <div>
              <p className="mb-1.5 text-[10px] font-semibold uppercase tracking-[0.18em] text-[var(--muted)]">
                Presentation
              </p>
              <div className="grid gap-2 sm:grid-cols-3">
                {CATALOG_PRESENTATION_OPTIONS.map((option) => (
                  <button
                    key={option.id}
                    type="button"
                    aria-pressed={automationPresentation === option.id}
                    onClick={() => setAutomationPresentation(option.id)}
                    className={cn(
                      "rounded-xl border px-3 py-2 text-left transition",
                      automationPresentation === option.id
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

            <div>
              <p className="mb-1.5 text-[10px] font-semibold uppercase tracking-[0.18em] text-[var(--muted)]">
                Processing mode
              </p>
              <div className="grid gap-2 sm:grid-cols-2">
                {CATALOG_PROCESSING_MODE_OPTIONS.map((option) => (
                  <button
                    key={option.id}
                    type="button"
                    aria-pressed={automationMode === option.id}
                    onClick={() => setAutomationMode(option.id)}
                    className={cn(
                      "rounded-xl border px-3 py-2 text-left transition",
                      automationMode === option.id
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

            <div className="grid gap-3 sm:grid-cols-3">
              <Field label="Product limit">
                <Select
                  value={String(automationProductLimit)}
                  onChange={(event) =>
                    setAutomationProductLimit(
                      event.target.value === "all"
                        ? "all"
                        : (Number(event.target.value) as CatalogProductLimit),
                    )
                  }
                >
                  {CATALOG_PRODUCT_LIMITS.map((limit) => (
                    <option key={String(limit)} value={String(limit)}>
                      {limit === "all" ? "All Products" : limit}
                    </option>
                  ))}
                </Select>
              </Field>
              <Field label="Image quality">
                <Select
                  value={automationQuality}
                  onChange={(event) =>
                    setAutomationQuality(event.target.value as "low" | "medium" | "high")
                  }
                >
                  {CATALOG_QUALITY_OPTIONS.map((option) => (
                    <option key={option.id} value={option.id}>
                      {option.label}
                    </option>
                  ))}
                </Select>
              </Field>
              <Field
                label="Maximum generation budget (USD)"
                hint="Paid generation stops once this budget is reached."
              >
                <Input
                  type="number"
                  min={0}
                  step={0.5}
                  value={maxBudgetUsd}
                  disabled={automationMode === "analyze_only"}
                  onChange={(event) => setMaxBudgetUsd(event.target.value)}
                />
              </Field>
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
                  Skip previously generated products
                </span>
                <span className="mt-0.5 block text-[10px] leading-relaxed text-[var(--muted-2)]">
                  Enabled by default. Products already generated in the selected folders are not
                  processed again.
                </span>
              </span>
            </label>

            <label className="flex items-start gap-2.5 rounded-xl border border-[var(--border)] bg-[var(--surface-2)]/40 p-3">
              <input
                type="checkbox"
                checked={allowMissingErpFallback}
                onChange={(event) => setAllowMissingErpFallback(event.target.checked)}
                className="mt-0.5 h-4 w-4 accent-[var(--accent)]"
              />
              <span>
                <span className="block text-[11px] font-medium text-[var(--ink)]">
                  Allow AI-only classification when ERP data is missing
                </span>
                <span className="mt-0.5 block text-[10px] leading-relaxed text-[var(--muted-2)]">
                  Off by default. Products whose barcode has no ERP record (ERP_RECORD_NOT_FOUND) or
                  no Print Description (PRINT_DESCRIPTION_MISSING) are flagged for manual review and
                  no paid generation runs. Enable this only to explicitly approve fallback
                  processing with the available ERP metadata and image analysis. Conflicting ERP
                  records always require manual review.
                </span>
              </span>
            </label>

            <div className="rounded-2xl border border-[var(--border)] bg-[var(--surface-2)]/50 p-3 text-[10px] leading-relaxed text-[var(--muted)]">
              {automationMode === "analyze_generate" ? (
                <>
                  <p>
                    <span className="font-medium text-[var(--ink)]">Estimated cost:</span>{" "}
                    {formatUsd(automationPerImageUsd)} per product × {plannedCount} ={" "}
                    {formatUsd(automationPerImageUsd * plannedCount)} with{" "}
                    {provider === "gemini" ? "Gemini" : "OpenAI"} ({imageModelLabel(activeModel)}).
                    Generation stops at the{" "}
                    {formatUsd(Number.isFinite(Number(maxBudgetUsd)) ? Number(maxBudgetUsd) : 0)}{" "}
                    budget. Daily and monthly spending limits still apply.
                  </p>
                  <p className="mt-1.5">
                    The worker analyzes each product, picks an existing template, builds its prompt,
                    generates the catalog image, checks product fidelity and saves output under
                    outputs/&lt;folder&gt;/.
                  </p>
                </>
              ) : (
                <p>
                  Analyze Only identifies products, reads their attributes, picks an existing template
                  and builds each product-specific prompt. No paid image generation runs.
                </p>
              )}
              <p className="mt-1.5">
                Every product barcode is looked up in the read-only Woven Essence ERP{" "}
                <code className="rounded bg-[var(--surface)] px-1">barcodeLabel</code> collection.
                The ERP Print Description drives product classification and the prompt; products
                with missing or conflicting ERP data are flagged for review instead of generated.
              </p>
              <p className="mt-1.5">
                Original Cloudflare R2 images are always read-only and are never overwritten or
                deleted.
              </p>
            </div>
          </div>
        )}
      </Dialog>

      <Dialog
        open={Boolean(descriptionTarget)}
        onClose={() => {
          if (!savingDescription) setDescriptionTarget(null);
        }}
        title="Manual product description"
        description="Enter the product description when the ERP record is missing or its Print Description is empty. It is stored in WeaveVision only and never written to the ERP database."
        size="md"
        footer={
          <>
            <Button
              size="sm"
              variant="outline"
              onClick={() => setDescriptionTarget(null)}
              disabled={savingDescription}
            >
              Cancel
            </Button>
            <Button size="sm" onClick={() => void saveDescription()} disabled={savingDescription}>
              {savingDescription ? (
                <Spinner className="h-3.5 w-3.5" />
              ) : (
                <Check className="h-3.5 w-3.5" />
              )}
              Save description
            </Button>
          </>
        }
      >
        {descriptionTarget ? (
          <div className="space-y-3">
            <div className="rounded-xl border border-[var(--border)] bg-[var(--surface-2)]/50 p-3 text-[11px] leading-relaxed text-[var(--muted)]">
              <p>
                <span className="font-medium text-[var(--ink)]">
                  {descriptionTarget.item.label}
                </span>
                {descriptionTarget.item.barcode ? (
                  <>
                    {" "}
                    · Barcode{" "}
                    <span className="font-mono">{descriptionTarget.item.barcode}</span>
                  </>
                ) : null}
              </p>
              {descriptionTarget.item.erp?.itemCode ? (
                <p className="mt-0.5">ERP item code: {descriptionTarget.item.erp.itemCode}</p>
              ) : null}
              {descriptionTarget.item.erpMatchStatus ? (
                <p className="mt-1.5 flex flex-wrap items-center gap-1.5">
                  <Badge
                    variant={ERP_MATCH_BADGE_VARIANT[descriptionTarget.item.erpMatchStatus]}
                  >
                    {ERP_MATCH_STATUS_LABELS[descriptionTarget.item.erpMatchStatus]}
                  </Badge>
                  {descriptionTarget.item.erpMatchCode ? (
                    <span className="font-mono text-[10px] text-[var(--muted-2)]">
                      {descriptionTarget.item.erpMatchCode}
                    </span>
                  ) : null}
                </p>
              ) : null}
              {descriptionTarget.item.reviewReason ? (
                <p className="mt-1.5 text-amber-700 dark:text-amber-300">
                  {descriptionTarget.item.reviewReason}
                </p>
              ) : null}
            </div>
            <Field
              label="Product description"
              hint="Example: BANARASI SILK SAREE, COTTON FABRIC, EMBROIDERED DUPATTA. Leave empty to clear a previously saved manual description."
            >
              <Textarea
                value={descriptionText}
                maxLength={300}
                onChange={(event) => setDescriptionText(event.target.value)}
                className="min-h-[70px] text-xs"
                placeholder="Describe the exact product for catalog generation"
              />
            </Field>
            {descriptionError ? (
              <p className="flex items-start gap-1.5 rounded-lg bg-[var(--danger)]/10 px-3 py-2 text-[11px] text-[var(--danger)]">
                <AlertCircle className="mt-0.5 h-3.5 w-3.5 shrink-0" />
                {descriptionError}
              </p>
            ) : null}
          </div>
        ) : null}
      </Dialog>

      <Dialog
        open={promptOpen}
        onClose={() => setPromptOpen(false)}
        title="Prompt for each product"
        description="This is the exact text sent with each product photo and its reference images. Change the settings to update it."
        size="lg"
        footer={
          <Button size="sm" variant="outline" onClick={() => setPromptOpen(false)}>
            Close
          </Button>
        }
      >
        <pre className="whitespace-pre-wrap rounded-xl border border-[var(--border)] bg-[var(--surface-2)] p-3 font-mono text-[11px] leading-relaxed text-[var(--muted)]">
          {previewPrompt}
        </pre>
      </Dialog>
    </div>
  );
}
