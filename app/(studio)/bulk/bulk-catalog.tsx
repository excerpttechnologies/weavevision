/* eslint-disable @next/next/no-img-element */
"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import Link from "next/link";
import {
  AlertCircle,
  CheckCircle2,
  Clock,
  Download,
  FileText,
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
  CustomModelRecord,
  GenerationSettings,
  ModelProfile,
  TemplateRecord,
} from "@/lib/types";
import { cn, formatDateTime } from "@/lib/utils";

type QueuedProduct = { key: string; label: string; url: string };
type ConnectionState = "checking" | "connected" | "error";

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
  if (item.status === "failed") {
    return <AlertCircle className="h-4 w-4 shrink-0 text-[var(--danger)]" aria-label="Failed" />;
  }
  if (item.status === "processing") {
    return <Spinner className="h-3.5 w-3.5 shrink-0 text-[var(--accent)]" />;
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

  const [provider, setProvider] = useState<AiProvider>(defaultProvider);
  const [serverImageModel, setServerImageModel] = useState(model);
  const [serverGeminiModel, setServerGeminiModel] = useState(geminiModel);
  const [connectionState, setConnectionState] = useState<ConnectionState>("checking");
  const [connectionMessage, setConnectionMessage] = useState(
    "Checking the server API key and image model.",
  );
  const [connectionRefresh, setConnectionRefresh] = useState(0);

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
  const active = jobs.some((job) => isBulkJobActive(job.status));
  const activeModel = provider === "gemini" ? serverGeminiModel : serverImageModel;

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
    if (!active) return;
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
  }, [active]);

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

  return (
    <div>
      <PageHeader
        eyebrow="Bulk catalog"
        title="Queue many products. Download one ZIP."
        description="Add product photos, choose one look for all of them, and let the background worker generate the catalog one product at a time. When products are ready, download all images as one ZIP file."
        actions={
          <>
            <Badge variant={queueReady ? "success" : "warning"}>
              {queueReady ? "Queue connected" : "Queue not set up"}
            </Badge>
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

            <div>
              <p className="mb-1.5 text-[10px] font-semibold uppercase tracking-[0.18em] text-[var(--muted)]">
                AI Image Provider
              </p>
              <div className="grid grid-cols-2 gap-1 rounded-xl bg-[var(--surface-2)] p-1">
                {(["openai", "gemini"] as const).map((p) => (
                  <button
                    key={p}
                    type="button"
                    aria-pressed={provider === p}
                    onClick={() => {
                      setProvider(p);
                      setConnectionState("checking");
                      setConnectionMessage("Checking the server API key and image model.");
                      setConnectionRefresh((value) => value + 1);
                    }}
                    className={cn(
                      "rounded-lg px-3 py-2 text-center text-[11px] transition",
                      provider === p
                        ? "bg-[var(--surface)] font-semibold text-[var(--ink)] shadow-sm"
                        : "text-[var(--muted)] hover:text-[var(--ink)]",
                    )}
                  >
                    <span className="block font-medium uppercase tracking-wider">
                      {p === "openai" ? "OpenAI" : "Gemini"}
                    </span>
                    <span className="mt-0.5 block truncate text-[9px] font-normal normal-case tracking-normal text-[var(--muted-2)]">
                      {p === "openai" ? serverImageModel : serverGeminiModel}
                    </span>
                  </button>
                ))}
              </div>
              <div className="mt-2 flex items-start justify-between gap-2 rounded-lg border border-[var(--border)] bg-[var(--surface-2)] px-2.5 py-2">
                <div className="flex min-w-0 items-start gap-2">
                  <span
                    className={cn(
                      "mt-1 h-2 w-2 shrink-0 rounded-full",
                      connectionState === "connected"
                        ? "bg-emerald-500"
                        : connectionState === "error"
                          ? "bg-[var(--danger)]"
                          : "animate-pulse bg-amber-500",
                    )}
                  />
                  <div className="min-w-0">
                    <p className="text-[10px] font-medium text-[var(--ink)]">
                      {connectionState === "connected"
                        ? `${provider === "gemini" ? "Gemini" : "OpenAI"} connected`
                        : connectionState === "error"
                          ? `${provider === "gemini" ? "Gemini" : "OpenAI"} connection issue`
                          : `Checking ${provider === "gemini" ? "Gemini" : "OpenAI"} connection`}
                    </p>
                    <p className="mt-0.5 text-[9px] leading-relaxed text-[var(--muted-2)]">
                      {connectionMessage}
                    </p>
                  </div>
                </div>
                <button
                  type="button"
                  aria-label="Check API connection"
                  title="Check API connection"
                  disabled={connectionState === "checking"}
                  onClick={() => {
                    setConnectionState("checking");
                    setConnectionMessage("Checking the server API key and image model.");
                    setConnectionRefresh((value) => value + 1);
                  }}
                  className="shrink-0 rounded-md p-1 text-[var(--muted)] hover:bg-[var(--surface-2)] disabled:opacity-50"
                >
                  <RefreshCw className="h-3.5 w-3.5" />
                </button>
              </div>
            </div>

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
            {active ? "Updating every few seconds…" : "Every image needs a human review before publishing."}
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
              const finished = job.completedItems + job.failedItems;
              const percent = job.totalItems > 0 ? Math.round((finished / job.totalItems) * 100) : 0;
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
                    </div>
                    {job.completedItems > 0 ? (
                      <a
                        href={`/api/bulk/${job.id}/zip`}
                        download
                        className={cn(buttonVariants({ size: "sm" }), "h-8 shrink-0 gap-1.5 px-3 text-[11px]")}
                      >
                        <Download className="h-3.5 w-3.5" />
                        Download ZIP
                      </a>
                    ) : null}
                  </div>

                  <div className="px-5 py-4">
                    <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] text-[var(--muted)]">
                      <span>
                        {job.completedItems} of {job.totalItems} product
                        {job.totalItems === 1 ? "" : "s"} ready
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
                            ) : (
                              <p className="mt-0.5 text-[10px] capitalize text-[var(--muted-2)]">
                                {item.status}
                              </p>
                            )}
                          </div>
                          <ItemStatus item={item} />
                        </div>
                      ))}
                    </div>
                  </div>
                </Card>
              );
            })}
          </div>
        )}
      </section>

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
