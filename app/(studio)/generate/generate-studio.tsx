/* eslint-disable @next/next/no-img-element */
"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import Link from "next/link";
import {
  AlertCircle,
  ArrowLeftRight,
  Bookmark,
  BookmarkCheck,
  Check,
  CheckCircle2,
  Copy,
  Download,
  FileText,
  ImagePlus,
  Images,
  Info,
  Link2,
  Maximize2,
  Minus,
  Plus,
  RefreshCw,
  RotateCcw,
  ScanSearch,
  ShieldCheck,
  Sparkles,
  Upload,
  X,
} from "lucide-react";
import { PageHeader } from "@/components/page-header";
import { Badge } from "@/components/ui/badge";
import { Button, buttonVariants } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Dialog } from "@/components/ui/dialog";
import { Field, Input, Label, Select, Textarea } from "@/components/ui/input";
import { Spinner } from "@/components/ui/spinner";
import { MODEL_LIBRARY } from "@/lib/models";
import {
  AI_LABEL_NOTICE,
  ASPECT_OPTIONS,
  ATTRIBUTE_FIELDS,
  BACKGROUNDS,
  DEFAULT_STYLE_REFERENCE_URL,
  GARMENT_CATEGORIES,
  LIGHTING_OPTIONS,
  POSES,
  QUALITY_OPTIONS,
  SUBJECTS,
} from "@/lib/options";
import { buildPrompt, findSubject } from "@/lib/prompt-builder";
import { estimateGenerationCost, formatInr, formatUsd, imageModelLabel } from "@/lib/pricing";
import type {
  AppSettings,
  CustomModelRecord,
  GenerationRecord,
  GenerationSettings,
  ModelProfile,
  ProductAttributes,
  TemplateRecord,
} from "@/lib/types";
import { cn, formatDateTime } from "@/lib/utils";

type UploadedImage = { url: string; name: string };
type Stage = "idle" | "preparing" | "generating" | "saving" | "completed" | "failed";
type APIConnectionState = "checking" | "connected" | "error";

const POSE_ICONS: Record<string, string> = {
  "full-length-front": "M12 3a2.2 2.2 0 1 0 0 4.4A2.2 2.2 0 0 0 12 3ZM8 9h8M12 9v6M9 21l3-6 3 6",
  "full-length-back": "M12 3a2.2 2.2 0 1 0 0 4.4A2.2 2.2 0 0 0 12 3ZM8 9h8M12 9v6M9 21l3-6 3 6",
  "side-view": "M12 3a2.2 2.2 0 1 0 0 4.4A2.2 2.2 0 0 0 12 3ZM12 8v7M9 21l3-6 3 6",
  "three-quarter": "M12 3a2.2 2.2 0 1 0 0 4.4A2.2 2.2 0 0 0 12 3ZM8 9h8M12 9v6M8 21l4-6 4 6",
  walking: "M12 3a2.2 2.2 0 1 0 0 4.4A2.2 2.2 0 0 0 12 3ZM9 9h6l2 5-4 7M9 21l1-6-3-3",
  sitting: "M12 3a2.2 2.2 0 1 0 0 4.4A2.2 2.2 0 0 0 12 3ZM8 8h8v6H8zM8 14v7M16 14v7",
  "traditional-standing": "M12 3a2.2 2.2 0 1 0 0 4.4A2.2 2.2 0 0 0 12 3ZM8 9h8M12 9v7M8 21l4-5 4 5",
  "pallu-display": "M12 3a2.2 2.2 0 1 0 0 4.4A2.2 2.2 0 0 0 12 3ZM8 9h8l3 9M12 9v6M8 21l4-6 4 6",
  "fabric-close-up": "M4 6h16v12H4zM8 10h8M8 14h5",
  editorial: "M12 3a2.2 2.2 0 1 0 0 4.4A2.2 2.2 0 0 0 12 3ZM8 9h8M12 9v6M8 21l4-6 4 6",
};

const TEMPLATE_SUBJECTS: Record<string, string> = {
  "saree-black-mannequin": "black-mannequin",
  "saree-white-mannequin": "white-mannequin",
  "saree-indian-model": "indian-model",
  "luxury-traditional-photoshoot": "indian-model",
};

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

function newRequestId(): string {
  try {
    return crypto.randomUUID();
  } catch {
    return `req-${Date.now()}-${Math.random().toString(36).slice(2)}`;
  }
}

function Section({
  title,
  hint,
  children,
  className,
}: {
  title: string;
  hint?: React.ReactNode;
  children: React.ReactNode;
  className?: string;
}) {
  return (
    <div className={cn("border-t border-[var(--border)] px-4 py-4 first:border-t-0", className)}>
      <div className="mb-3 flex items-center justify-between gap-2">
        <p className="text-[10px] font-semibold uppercase tracking-[0.18em] text-[var(--muted)]">
          {title}
        </p>
        {hint ? <span className="text-[10px] text-[var(--muted-2)]">{hint}</span> : null}
      </div>
      {children}
    </div>
  );
}

function Segmented<T extends string>({
  options,
  value,
  onChange,
}: {
  options: { id: T; label: string; note?: string }[];
  value: T;
  onChange: (value: T) => void;
}) {
  return (
    <div className="grid grid-flow-col auto-cols-fr gap-1 rounded-xl bg-[var(--surface-2)] p-1">
      {options.map((option) => (
        <button
          key={option.id}
          type="button"
          aria-pressed={value === option.id}
          onClick={() => onChange(option.id)}
          className={cn(
            "rounded-lg px-2 py-1.5 text-center text-[11px] transition",
            value === option.id
              ? "bg-[var(--surface)] font-medium text-[var(--ink)] shadow-sm"
              : "text-[var(--muted)] hover:text-[var(--ink)]",
          )}
        >
          <span className="block">{option.label}</span>
          {option.note ? (
            <span className="block text-[9px] uppercase tracking-wider text-[var(--muted-2)]">
              {option.note}
            </span>
          ) : null}
        </button>
      ))}
    </div>
  );
}

export function GenerateStudio({
  templates,
  settings,
  customModels,
  initialTemplateId,
  initialSubjectId,
  reuseId,
  model,
  geminiModel,
  defaultProvider = "openai",
}: {
  templates: TemplateRecord[];
  settings: AppSettings;
  customModels: CustomModelRecord[];
  initialTemplateId: string;
  initialSubjectId: string;
  reuseId: string;
  model: string;
  geminiModel?: string;
  defaultProvider?: "openai" | "gemini";
}) {
  const enabledTemplates = templates.filter((template) => template.enabled);
  const initialTemplate = enabledTemplates.find((item) => item.id === initialTemplateId) ?? enabledTemplates[0];
  const initialCustom = customModels.find((item) => item.id === initialSubjectId);
  const initialSubject =
    (initialCustom ? customToProfile(initialCustom) : findSubject(initialSubjectId)) ||
    findSubject(TEMPLATE_SUBJECTS[initialTemplate?.id ?? ""] ?? "") ||
    findSubject("black-mannequin");

  const [productImages, setProductImages] = useState<UploadedImage[]>([]);
  const [fabricImages, setFabricImages] = useState<UploadedImage[]>([]);
  const [generationMode, setGenerationMode] = useState<"reference" | "text">("reference");
  const [styleUrl, setStyleUrl] = useState(DEFAULT_STYLE_REFERENCE_URL);
  const [styleUrlInput, setStyleUrlInput] = useState(DEFAULT_STYLE_REFERENCE_URL);
  const [styleName, setStyleName] = useState("Default boutique reference");

  const [provider, setProvider] = useState<"openai" | "gemini">(defaultProvider);

  const [category, setCategory] = useState("saree");
  const [templateId, setTemplateId] = useState(initialTemplate?.id ?? "");
  const [subjectId, setSubjectId] = useState(initialSubject?.id ?? "black-mannequin");
  const [backgroundId, setBackgroundId] = useState(
    initialTemplate?.id === "luxury-traditional-photoshoot" ? "palace" : "floral-showroom",
  );
  const [poseId, setPoseId] = useState("full-length-front");
  const [lighting, setLighting] = useState("soft-studio");
  const [quality, setQuality] = useState<"low" | "medium" | "high">("medium");
  const [aspect, setAspect] = useState<"portrait" | "square" | "landscape">("portrait");
  const [count, setCount] = useState(1);
  const [customInstructions, setCustomInstructions] = useState("");
  const [outfitType, setOutfitType] = useState("Kurti");
  const [attributes, setAttributes] = useState<ProductAttributes>({});
  const [attributesOpen, setAttributesOpen] = useState(false);
  const [analyzing, setAnalyzing] = useState(false);
  const [analysisError, setAnalysisError] = useState("");
  const [analysis, setAnalysis] = useState<{ costUsd: number; model: string } | null>(null);

  const [editedPrompt, setEditedPrompt] = useState<string | null>(null);
  const [promptOpen, setPromptOpen] = useState(false);
  const [draftPrompt, setDraftPrompt] = useState("");
  const [copied, setCopied] = useState(false);

  const [productUrl, setProductUrl] = useState("");
  const [importing, setImporting] = useState(false);
  const [uploading, setUploading] = useState(0);
  const [uploadError, setUploadError] = useState("");

  const [stage, setStage] = useState<Stage>("idle");
  const [actionError, setActionError] = useState("");
  const [generationProgressMessage, setGenerationProgressMessage] = useState("");
  const [result, setResult] = useState<GenerationRecord | null>(null);
  const [activeIndex, setActiveIndex] = useState(0);
  const [compare, setCompare] = useState(false);
  const [fullscreen, setFullscreen] = useState(false);
  const [connectionRefresh, setConnectionRefresh] = useState(0);
  const [connectionState, setConnectionState] = useState<APIConnectionState>("checking");
  const [connectionMessage, setConnectionMessage] = useState("Checking the server API key and image model.");
  const [serverImageModel, setServerImageModel] = useState(model);
  const [serverGeminiModel, setServerGeminiModel] = useState(geminiModel ?? "");

  const productInputRef = useRef<HTMLInputElement>(null);
  const fabricInputRef = useRef<HTMLInputElement>(null);
  const styleInputRef = useRef<HTMLInputElement>(null);
  const loadedReuse = useRef("");
  const generateInFlight = useRef(false);

  const customProfiles: ModelProfile[] = useMemo(
    () => customModels.map(customToProfile),
    [customModels],
  );
  const template = enabledTemplates.find((item) => item.id === templateId) ?? enabledTemplates[0];
  const subject = findSubject(subjectId, customProfiles);
  const background = BACKGROUNDS.find((item) => item.id === backgroundId) ?? BACKGROUNDS[0];
  const pose = POSES.find((item) => item.id === poseId) ?? POSES[0];
  const lightingOption = LIGHTING_OPTIONS.find((item) => item.id === lighting) ?? LIGHTING_OPTIONS[0];
  const aspectOption = ASPECT_OPTIONS.find((item) => item.id === aspect) ?? ASPECT_OPTIONS[0];
  const qualityOption = QUALITY_OPTIONS.find((item) => item.id === quality) ?? QUALITY_OPTIONS[1];
  const generating = stage === "preparing" || stage === "generating" || stage === "saving";
  const generateDisabledReason = generating
    ? "Generation is already running."
    : connectionState !== "connected"
      ? connectionMessage
      : generationMode === "reference" && productImages.length === 0
        ? "Upload at least one product image before generating."
        : !template
          ? "Choose a prompt template before generating."
          : "";
  const canSubmitGeneration = Boolean(template) && generateDisabledReason === "";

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

  const prompt = useMemo(() => {
    if (!template) return "";
    const referenceMode = generationMode === "reference";
    return buildPrompt({
      template,
      settings: promptSettings,
      attributes,
      customInstructions,
      styleReferenceSupplied: referenceMode && Boolean(styleUrl.trim()),
      subjectReferenceSupplied: referenceMode && Boolean(subject?.referenceImage),
      productImageCount: referenceMode ? productImages.length + fabricImages.length : 0,
      outfitType,
      subject,
    });
  }, [
    template,
    promptSettings,
    attributes,
    customInstructions,
    generationMode,
    styleUrl,
    productImages.length,
    fabricImages.length,
    outfitType,
    subject,
  ]);

  const finalPrompt = editedPrompt ?? prompt;
  const activeModel = provider === "gemini" ? serverGeminiModel : serverImageModel;
  const estimate = useMemo(
    () =>
      estimateGenerationCost({
        model: activeModel,
        quality,
        size: aspectOption.size,
        promptChars: finalPrompt.length,
        inputImageCount:
          generationMode === "reference"
            ? productImages.length +
              fabricImages.length +
              (styleUrl.trim() ? 1 : 0) +
              (subject?.referenceImage ? 1 : 0)
            : 0,
        outputCount: count,
        usdToInr: settings.usdToInr,
      }),
    [
      activeModel,
      quality,
      aspectOption.size,
      finalPrompt.length,
      generationMode,
      productImages.length,
      fabricImages.length,
      styleUrl,
      subject?.referenceImage,
      count,
      settings.usdToInr,
    ],
  );

  const filledAttributes = ATTRIBUTE_FIELDS.filter((field) =>
    attributes[field.key]?.trim(),
  ).length;
  const isOutfitTemplate = template?.id === "fabric-to-outfit";
  const showOutfit =
    isOutfitTemplate || category === "raw-fabric" || category === "dupatta";
  const resultAspect =
    result?.settings.aspectRatio === "square"
      ? "aspect-square"
      : result?.settings.aspectRatio === "landscape"
        ? "aspect-[3/2]"
        : "aspect-[2/3]";
  const selectedImage =
    result && result.generatedImageUrls[activeIndex]
      ? result.generatedImageUrls[activeIndex]
      : result?.generatedImageUrls[0] ?? "";

  // Load provider model names from the server on first render.
  useEffect(() => {
    void fetch("/api/images/generate")
      .then((r) => r.json())
      .then((data: { providers?: { openai?: { model?: string }; gemini?: { model?: string } } }) => {
        if (data.providers?.openai?.model) setServerImageModel(data.providers.openai.model);
        if (data.providers?.gemini?.model) setServerGeminiModel(data.providers.gemini.model);
      })
      .catch(() => { /* non-fatal */ });
  }, []);

  useEffect(() => {
    let cancelled = false;
    void (async () => {
      try {
        const response = await fetch(`/api/images/status?provider=${provider}`, { cache: "no-store" });
        const data = (await response.json()) as {
          status?: string;
          imageModel?: string;
          message?: string;
          error?: string;
          provider?: string;
        };
        if (cancelled) return;
        // Update only the model state for the provider that was actually checked.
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
  }, [model, connectionRefresh, provider]);

  useEffect(() => {
    if (!reuseId || loadedReuse.current === reuseId) return;
    loadedReuse.current = reuseId;
    let cancelled = false;
    (async () => {
      try {
        const response = await fetch(`/api/images/${reuseId}`);
        const data = (await response.json()) as { generation?: GenerationRecord; error?: string };
        if (!response.ok || !data.generation || cancelled) return;
        const generation = data.generation;
        setProductImages(
          (generation.productImages ?? []).map((url, index) => ({
            url,
            name: `Product reference ${index + 1}`,
          })),
        );
        setFabricImages(
          (generation.fabricImages ?? []).map((url, index) => ({
            url,
            name: `Fabric reference ${index + 1}`,
          })),
        );
        setGenerationMode(generation.settings.generationMode ?? "reference");
        setStyleUrl(generation.styleReferenceUrl ?? "");
        setStyleUrlInput(generation.styleReferenceUrl ?? "");
        setCategory(generation.settings.category);
        setTemplateId(generation.templateId);
        setSubjectId(generation.settings.subjectId);
        setBackgroundId(generation.settings.backgroundId);
        setPoseId(generation.settings.poseId);
        setLighting(generation.settings.lighting);
        setQuality(
          generation.settings.quality === "low" ||
            generation.settings.quality === "high"
            ? generation.settings.quality
            : "medium",
        );
        setAspect(generation.settings.aspectRatio);
        setCount(generation.settings.count);
        setAttributes(generation.attributes ?? {});
        setEditedPrompt(generation.prompt);
        setResult(generation);
        setActiveIndex(0);
        setStage("completed");
      } catch {
        // A failed reuse fetch leaves the studio ready for a fresh upload.
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [reuseId]);

  async function uploadOne(file: File): Promise<UploadedImage> {
    if (!["image/jpeg", "image/png", "image/webp"].includes(file.type)) {
      throw new Error("Use a JPG, PNG or WebP image.");
    }
    if (file.size > 20 * 1024 * 1024) {
      throw new Error("The image is larger than 20 MB.");
    }
    const form = new FormData();
    form.append("file", file);
    const response = await fetch("/api/upload", { method: "POST", body: form });
    const data = (await response.json()) as { url?: string; error?: string };
    if (!response.ok || !data.url) {
      throw new Error(data.error ?? "The upload failed.");
    }
    return { url: data.url, name: file.name };
  }

  async function handleFiles(files: File[], kind: "product" | "fabric" | "style") {
    setUploadError("");
    if (!files.length) return;
    const max = kind === "product" ? 4 : kind === "fabric" ? 2 : 1;
    const current =
      kind === "product" ? productImages.length : kind === "fabric" ? fabricImages.length : 0;
    const allowed = files.slice(0, Math.max(0, max - current));
    if (!allowed.length) {
      setUploadError(
        kind === "style"
          ? "Only one style reference is allowed."
          : `You can add up to ${max} ${kind === "product" ? "product" : "fabric"} images.`,
      );
      return;
    }
    setUploading((value) => value + allowed.length);
    for (const file of allowed) {
      try {
        const uploaded = await uploadOne(file);
        if (kind === "product") {
          setProductImages((previous) =>
            previous.length < 4 ? [...previous, uploaded] : previous,
          );
        } else if (kind === "fabric") {
          setFabricImages((previous) =>
            previous.length < 2 ? [...previous, uploaded] : previous,
          );
        } else {
          setStyleUrl(uploaded.url);
          setStyleUrlInput(uploaded.url);
          setStyleName(file.name);
          setEditedPrompt(null);
        }
      } catch (error) {
        setUploadError(error instanceof Error ? error.message : "The upload failed.");
      } finally {
        setUploading((value) => value - 1);
      }
    }
  }

  async function importProductUrl() {
    const url = productUrl.trim();
    if (!url) return;
    if (productImages.length >= 4) {
      setUploadError("You can add up to 4 product images.");
      return;
    }
    setImporting(true);
    setUploadError("");
    try {
      const response = await fetch("/api/images/import", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ url }),
      });
      const data = (await response.json()) as { url?: string; error?: string };
      if (!response.ok || !data.url) throw new Error(data.error ?? "The image could not be imported.");
      setProductImages((previous) => [...previous, { url: data.url as string, name: url }]);
      setProductUrl("");
      setEditedPrompt(null);
    } catch (error) {
      setUploadError(error instanceof Error ? error.message : "The image could not be imported.");
    } finally {
      setImporting(false);
    }
  }

  function removeProduct(index: number) {
    setProductImages((previous) => previous.filter((_, itemIndex) => itemIndex !== index));
    setEditedPrompt(null);
  }

  function replaceProduct(index: number) {
    removeProduct(index);
    productInputRef.current?.click();
  }

  async function analyzeProduct() {
    const urls = [...productImages, ...fabricImages].map((image) => image.url).slice(0, 3);
    if (!urls.length) {
      setAnalysisError("Upload a product image before analysis.");
      return;
    }
    setAnalyzing(true);
    setAnalysisError("");
    try {
      const response = await fetch("/api/images/analyze", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ imageUrls: urls, category, provider }),
      });
      const data = (await response.json()) as {
        attributes?: ProductAttributes;
        costUsd?: number;
        model?: string;
        error?: string;
      };
      if (!response.ok || !data.attributes) {
        throw new Error(data.error ?? "Product analysis failed.");
      }
      setAttributes((previous) => ({ ...previous, ...data.attributes, category }));
      setAnalysis({ costUsd: data.costUsd ?? 0, model: data.model ?? "vision model" });
      setAttributesOpen(true);
      setEditedPrompt(null);
    } catch (error) {
      setAnalysisError(error instanceof Error ? error.message : "Product analysis failed.");
    } finally {
      setAnalyzing(false);
    }
  }

  function chooseTemplate(id: string) {
    setTemplateId(id);
    setEditedPrompt(null);
    const mapped = TEMPLATE_SUBJECTS[id];
    if (mapped && findSubject(mapped)) setSubjectId(mapped);
  }

  function chooseCategory(id: string) {
    setCategory(id);
    setEditedPrompt(null);
    if (id === "raw-fabric" || id === "dupatta") {
      const fabricTemplate = enabledTemplates.find((item) => item.id === "fabric-to-outfit");
      if (fabricTemplate && template?.category !== "fabric") setTemplateId(fabricTemplate.id);
      setShowOutfitTrue();
    } else if (id === "saree" && template?.category === "fabric") {
      const sareeTemplate =
        enabledTemplates.find((item) => item.id === settings.defaultTemplateId) ??
        enabledTemplates.find((item) => item.category === "saree");
      if (sareeTemplate) setTemplateId(sareeTemplate.id);
    }
  }

  function setShowOutfitTrue() {
    if (!isOutfitTemplate) setOutfitType("Kurti");
  }

  async function generate() {
    if (generating || generateInFlight.current) return;
    if (generationMode === "reference" && !productImages.length) {
      setActionError("Upload at least one product image first, or choose text-to-image.");
      return;
    }
    if (!template) {
      setActionError("Choose a prompt template.");
      return;
    }
    generateInFlight.current = true;
    setActionError("");
    setGenerationProgressMessage("");
    setStage("preparing");
    setResult(null);
    setCompare(false);
    setActiveIndex(0);
    setStage("generating");
    try {
      for (let attempt = 0; attempt < 2; attempt += 1) {
        const response = await fetch("/api/images/generate", {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({
            requestId: newRequestId(),
            provider,
            generationMode,
            productImages:
              generationMode === "reference" ? productImages.map((image) => image.url) : [],
            fabricImages:
              generationMode === "reference" ? fabricImages.map((image) => image.url) : [],
            styleReferenceUrl: generationMode === "reference" ? styleUrl.trim() : "",
            templateId: template.id,
            category,
            subjectId,
            backgroundId,
            poseId,
            lighting,
            quality,
            aspectRatio: aspect,
            count,
            customInstructions,
            attributes,
            finalPrompt: editedPrompt ?? "",
            outfitType,
          }),
        });
        const data = (await response.json()) as {
          generation?: GenerationRecord;
          error?: string;
          code?: string;
          retryAfterSeconds?: number;
        };
        if (!response.ok || !data.generation) {
          const retryAfterSeconds = data.retryAfterSeconds ?? 2;
          if (
            attempt === 0 &&
            response.status === 429 &&
            data.code === "rate_limit_exceeded" &&
            retryAfterSeconds <= 30
          ) {
            setGenerationProgressMessage(
              `The image provider rate-limited the request. Retrying once in ${retryAfterSeconds} seconds.`,
            );
            await new Promise((resolve) => setTimeout(resolve, retryAfterSeconds * 1000));
            setGenerationProgressMessage("");
            continue;
          }
          setStage("failed");
          setActionError(
            data.error ??
              (data.code === "rate_limit_exceeded"
                ? `OpenAI asked us to wait ${retryAfterSeconds} seconds before retrying.`
                : "Generation failed."),
          );
          return;
        }
        setStage("saving");
        setResult(data.generation);
        setStage("completed");
        return;
      }
    } catch {
      setStage("failed");
      setActionError(
        "The server connection failed. Check the server log before you try again, so you do not pay twice.",
      );
    } finally {
      generateInFlight.current = false;
      setGenerationProgressMessage("");
    }
  }

  async function updateGeneration(patch: { saved?: boolean; reviewed?: boolean }) {
    if (!result) return;
    try {
      const response = await fetch(`/api/images/${result.id}`, {
        method: "PATCH",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(patch),
      });
      const data = (await response.json()) as { generation?: GenerationRecord };
      if (response.ok && data.generation) setResult(data.generation);
    } catch {
      setActionError("The change could not be saved.");
    }
  }

  async function downloadImage() {
    if (!selectedImage) return;
    try {
      const response = await fetch(selectedImage);
      if (!response.ok) throw new Error("download failed");
      const blob = await response.blob();
      const link = document.createElement("a");
      link.href = URL.createObjectURL(blob);
      link.download = `weavevision-${result?.id.slice(0, 8) ?? "image"}-${activeIndex + 1}.jpg`;
      document.body.appendChild(link);
      link.click();
      link.remove();
      URL.revokeObjectURL(link.href);
    } catch {
      window.open(selectedImage, "_blank", "noopener,noreferrer");
    }
  }

  async function copyText(value: string) {
    try {
      await navigator.clipboard.writeText(value);
      setCopied(true);
      setTimeout(() => setCopied(false), 1800);
    } catch {
      setActionError("The browser blocked clipboard access.");
    }
  }

  const errorMessage = actionError;

  return (
    <div>
      <PageHeader
        eyebrow="Creative studio"
        title="Generate catalog photographs."
        description={
          generationMode === "text"
            ? "Choose a look and create from the server-built prompt without sending reference images."
            : "Upload the product, choose a look and generate. The prompt is built on the server from the product image and your settings."
        }
        actions={
          <>
            <Link
              href="/templates"
              className={cn(buttonVariants({ variant: "outline", size: "sm" }), "gap-2")}
            >
              <FileText className="h-3.5 w-3.5" />
              Templates
            </Link>
            <Link
              href="/history"
              className={cn(buttonVariants({ variant: "outline", size: "sm" }), "gap-2")}
            >
              History
            </Link>
          </>
        }
      />

      <div className="grid min-w-0 grid-cols-1 gap-4 xl:grid-cols-[300px_340px_minmax(0,1fr)] xl:items-start">
        {/* LEFT: product upload */}
        <Card className="min-w-0 overflow-hidden xl:sticky xl:top-6">
          <div className="flex items-center justify-between border-b border-[var(--border)] px-4 py-3">
            <div className="flex items-center gap-2">
              <span className="flex h-7 w-7 items-center justify-center rounded-lg bg-[var(--accent-soft)] text-[var(--accent-strong)]">
                <ImagePlus className="h-3.5 w-3.5" />
              </span>
              <div>
                <p className="text-sm font-medium text-[var(--ink)]">Image source</p>
                <p className="text-[10px] text-[var(--muted-2)]">
                  {generationMode === "reference"
                    ? "The product image is the reference"
                    : "Create directly from the prompt"}
                </p>
              </div>
            </div>
            <Badge variant="accent">
              {generationMode === "reference" ? "Required" : "Optional"}
            </Badge>
          </div>

          <div className="space-y-4 p-4">
            <div className="space-y-2">
              <Segmented
                options={[
                  { id: "reference", label: "Reference image", note: "Edit" },
                  { id: "text", label: "Text to image", note: "Create" },
                ]}
                value={generationMode}
                onChange={(value) => {
                  setGenerationMode(value);
                  setEditedPrompt(null);
                }}
              />
              <p className="text-[10px] leading-relaxed text-[var(--muted-2)]">
                {generationMode === "reference"
                  ? "Uses the product photo and optional fabric/style references."
                  : "Creates from the generated prompt; uploaded product and style images are not sent."}
              </p>
            </div>

            <input
              ref={productInputRef}
              type="file"
              accept="image/jpeg,image/png,image/webp"
              multiple
              className="hidden"
              onChange={(event) => {
                void handleFiles(Array.from(event.target.files ?? []), "product");
                event.currentTarget.value = "";
              }}
            />

            <div
              onDragOver={(event) => event.preventDefault()}
              onDrop={(event) => {
                event.preventDefault();
                void handleFiles(Array.from(event.dataTransfer.files), "product");
              }}
              className="rounded-2xl border border-dashed border-[var(--border-strong)] bg-[var(--surface-2)]/60 p-3"
            >
              {productImages.length === 0 ? (
                <button
                  type="button"
                  onClick={() => productInputRef.current?.click()}
                  className="flex w-full flex-col items-center justify-center gap-2 rounded-xl px-3 py-8 text-center transition hover:bg-[var(--surface)]"
                >
                  <span className="flex h-10 w-10 items-center justify-center rounded-full bg-[var(--surface)] text-[var(--accent)] shadow-sm">
                    {uploading > 0 ? <Spinner /> : <Upload className="h-4 w-4" />}
                  </span>
                  <span className="text-xs font-medium text-[var(--ink)]">
                    {uploading > 0 ? "Uploading image…" : "Drop your saree photo here"}
                  </span>
                  <span className="text-[10px] leading-relaxed text-[var(--muted-2)]">
                    JPG, PNG or WebP · up to 20 MB
                  </span>
                  <span className="mt-1 rounded-full border border-[var(--border-strong)] bg-[var(--surface)] px-3 py-1 text-[10px] text-[var(--muted)]">
                    Browse files
                  </span>
                </button>
              ) : (
                <div>
                  <div className="relative overflow-hidden rounded-xl bg-[var(--surface)]">
                    <img
                      src={productImages[0].url}
                      alt="Original product"
                      className="aspect-[4/5] w-full object-contain"
                    />
                    <div className="absolute right-2 top-2 flex gap-1">
                      <button
                        type="button"
                        onClick={() => replaceProduct(0)}
                        className="rounded-full bg-black/60 px-2.5 py-1 text-[10px] text-white backdrop-blur hover:bg-black/75"
                      >
                        Replace
                      </button>
                      <button
                        type="button"
                        aria-label="Remove product image"
                        onClick={() => removeProduct(0)}
                        className="flex h-6 w-6 items-center justify-center rounded-full bg-black/60 text-white backdrop-blur hover:bg-black/75"
                      >
                        <X className="h-3 w-3" />
                      </button>
                    </div>
                    <span className="absolute bottom-2 left-2 rounded-full bg-black/55 px-2 py-0.5 text-[9px] uppercase tracking-wider text-white backdrop-blur">
                      Original
                    </span>
                  </div>

                  <div className="mt-2 flex flex-wrap gap-2">
                    {productImages.slice(1).map((image, index) => (
                      <div
                        key={image.url}
                        className="relative h-14 w-14 overflow-hidden rounded-lg border border-[var(--border)]"
                      >
                        <img src={image.url} alt="" className="h-full w-full object-cover" />
                        <button
                          type="button"
                          aria-label="Remove image"
                          onClick={() => removeProduct(index + 1)}
                          className="absolute right-0.5 top-0.5 flex h-4 w-4 items-center justify-center rounded-full bg-black/70 text-white"
                        >
                          <X className="h-2.5 w-2.5" />
                        </button>
                      </div>
                    ))}
                    {productImages.length < 4 ? (
                      <button
                        type="button"
                        onClick={() => productInputRef.current?.click()}
                        className="flex h-14 w-14 flex-col items-center justify-center gap-0.5 rounded-lg border border-dashed border-[var(--border-strong)] text-[var(--muted-2)] hover:border-[var(--accent)] hover:text-[var(--accent)]"
                      >
                        {uploading > 0 ? <Spinner className="h-3.5 w-3.5" /> : <Plus className="h-3.5 w-3.5" />}
                        <span className="text-[8px]">Add view</span>
                      </button>
                    ) : null}
                  </div>
                </div>
              )}
            </div>

            <div className="space-y-1.5">
              <Label htmlFor="product-url">Or paste an image URL</Label>
              <div className="flex gap-1.5">
                <div className="relative flex-1">
                  <Link2 className="absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-[var(--muted-2)]" />
                  <Input
                    id="product-url"
                    value={productUrl}
                    onChange={(event) => setProductUrl(event.target.value)}
                    placeholder="https://…/saree.jpg"
                    className="h-9 pl-8 text-xs"
                  />
                </div>
                <Button
                  size="sm"
                  variant="outline"
                  onClick={importProductUrl}
                  disabled={importing || !productUrl.trim()}
                  className="h-9 shrink-0"
                >
                  {importing ? <Spinner /> : "Add"}
                </Button>
              </div>
            </div>

            {uploadError ? (
              <p className="flex items-start gap-1.5 rounded-lg bg-[var(--danger)]/10 px-2.5 py-2 text-[10px] leading-relaxed text-[var(--danger)]">
                <AlertCircle className="mt-0.5 h-3 w-3 shrink-0" />
                {uploadError}
              </p>
            ) : null}

            <div className="rounded-xl border border-[var(--border)] p-3">
              <div className="mb-2 flex items-center justify-between">
                <p className="text-[11px] font-medium text-[var(--ink)]">Fabric references</p>
                <span className="text-[9px] uppercase tracking-wider text-[var(--muted-2)]">
                  Optional
                </span>
              </div>
              <p className="mb-2 text-[10px] leading-relaxed text-[var(--muted-2)]">
                Add extra close-ups of the border, pallu or weave. More views help product accuracy.
              </p>
              <input
                ref={fabricInputRef}
                type="file"
                accept="image/jpeg,image/png,image/webp"
                multiple
                className="hidden"
                onChange={(event) => {
                  void handleFiles(Array.from(event.target.files ?? []), "fabric");
                  event.currentTarget.value = "";
                }}
              />
              <div className="flex flex-wrap gap-1.5">
                {fabricImages.map((image, index) => (
                  <div
                    key={image.url}
                    className="relative h-12 w-12 overflow-hidden rounded-lg border border-[var(--border)]"
                  >
                    <img src={image.url} alt="" className="h-full w-full object-cover" />
                    <button
                      type="button"
                      aria-label="Remove fabric reference"
                      onClick={() =>
                        setFabricImages((previous) =>
                          previous.filter((_, itemIndex) => itemIndex !== index),
                        )
                      }
                      className="absolute right-0.5 top-0.5 flex h-4 w-4 items-center justify-center rounded-full bg-black/70 text-white"
                    >
                      <X className="h-2.5 w-2.5" />
                    </button>
                  </div>
                ))}
                {fabricImages.length < 2 ? (
                  <button
                    type="button"
                    onClick={() => fabricInputRef.current?.click()}
                    className="flex h-12 w-12 items-center justify-center rounded-lg border border-dashed border-[var(--border-strong)] text-[var(--muted-2)] hover:border-[var(--accent)] hover:text-[var(--accent)]"
                    aria-label="Add fabric reference"
                  >
                    <Plus className="h-4 w-4" />
                  </button>
                ) : null}
              </div>
            </div>

            <div className="rounded-xl border border-[var(--border)] p-3">
              <div className="mb-2 flex items-center justify-between">
                <p className="text-[11px] font-medium text-[var(--ink)]">Style reference</p>
                <span className="text-[9px] uppercase tracking-wider text-[var(--muted-2)]">
                  Set only
                </span>
              </div>
              <p className="mb-2 text-[10px] leading-relaxed text-[var(--muted-2)]">
                Controls the mannequin, background, camera and light. Never the saree design.
              </p>
              {styleUrl ? (
                <div className="relative mb-2 overflow-hidden rounded-lg border border-[var(--border)]">
                  <img
                    src={styleUrl}
                    alt="Style reference"
                    className="h-24 w-full object-cover"
                    onError={(event) => {
                      event.currentTarget.style.opacity = "0";
                    }}
                  />
                  <span className="absolute bottom-1 left-1 max-w-[90%] truncate rounded bg-black/55 px-1.5 py-0.5 text-[8px] text-white backdrop-blur">
                    {styleName}
                  </span>
                  <button
                    type="button"
                    aria-label="Remove style reference"
                    onClick={() => {
                      setStyleUrl("");
                      setStyleUrlInput("");
                      setStyleName("");
                      setEditedPrompt(null);
                    }}
                    className="absolute right-1 top-1 flex h-5 w-5 items-center justify-center rounded-full bg-black/65 text-white"
                  >
                    <X className="h-3 w-3" />
                  </button>
                </div>
              ) : null}
              <input
                ref={styleInputRef}
                type="file"
                accept="image/jpeg,image/png,image/webp"
                className="hidden"
                onChange={(event) => {
                  void handleFiles(Array.from(event.target.files ?? []), "style");
                  event.currentTarget.value = "";
                }}
              />
              <div className="flex gap-1.5">
                <Input
                  value={styleUrlInput}
                  onChange={(event) => setStyleUrlInput(event.target.value)}
                  placeholder="Style image URL"
                  className="h-8 text-[11px]"
                />
                <Button
                  size="sm"
                  variant="outline"
                  className="h-8 px-2 text-[10px]"
                  onClick={() => {
                    setStyleUrl(styleUrlInput.trim());
                    setStyleName("Custom style reference");
                    setEditedPrompt(null);
                  }}
                  disabled={!styleUrlInput.trim()}
                >
                  Apply
                </Button>
                <Button
                  size="sm"
                  variant="outline"
                  className="h-8 px-2"
                  onClick={() => styleInputRef.current?.click()}
                  aria-label="Upload style reference"
                >
                  <Upload className="h-3 w-3" />
                </Button>
              </div>
            </div>
          </div>
        </Card>

        {/* MIDDLE: settings */}
        <Card className="min-w-0 overflow-hidden">
          <div className="flex items-center justify-between gap-2 border-b border-[var(--border)] px-4 py-3">
            <div className="flex min-w-0 items-center gap-2">
              <span className="flex h-7 w-7 shrink-0 items-center justify-center rounded-lg bg-[var(--surface-2)] text-[var(--accent)]">
                <Sparkles className="h-3.5 w-3.5" />
              </span>
              <div className="min-w-0">
                <p className="truncate text-sm font-medium text-[var(--ink)]">Generation settings</p>
                <p className="text-[10px] text-[var(--muted-2)]">No prompt writing needed</p>
              </div>
            </div>
            <Button
              size="sm"
              onClick={generate}
              disabled={generating || !canSubmitGeneration}
              className="h-8 shrink-0 gap-1.5 px-3 text-[11px]"
            >
              {generating ? <Spinner className="h-3 w-3" /> : <Sparkles className="h-3 w-3" />}
              {generating ? "Working" : "Generate"}
            </Button>
            {generateDisabledReason ? (
              <p className="mt-1 text-right text-[9px] leading-relaxed text-[var(--muted-2)]">
                {generateDisabledReason}
              </p>
            ) : null}
          </div>

          <Section title="Product" hint="Category and template">
            <div className="space-y-3">
              <Field label="Garment category">
                <Select value={category} onChange={(event) => chooseCategory(event.target.value)}>
                  {GARMENT_CATEGORIES.map((item) => (
                    <option key={item.id} value={item.id}>
                      {item.name}
                    </option>
                  ))}
                </Select>
              </Field>
              <Field label="Prompt template">
                <Select value={template?.id ?? ""} onChange={(event) => chooseTemplate(event.target.value)}>
                  {enabledTemplates.map((item) => (
                    <option key={item.id} value={item.id}>
                      {item.name}
                    </option>
                  ))}
                </Select>
              </Field>
              {template ? (
                <p className="rounded-lg bg-[var(--surface-2)] px-2.5 py-2 text-[10px] leading-relaxed text-[var(--muted)]">
                  {template.description}
                </p>
              ) : null}
            </div>
          </Section>

          <Section
            title="Model or mannequin"
            hint={
              <Link href="/models" className="underline underline-offset-2">
                Library
              </Link>
            }
          >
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
            {subject ? <p className="mt-1.5 text-[10px] text-[var(--muted-2)]">{subject.description}</p> : null}
            {subject?.referenceImage ? (
              <div className="mt-2 flex items-center gap-2.5 rounded-xl border border-[var(--border)] bg-[var(--surface-2)]/60 p-2">
                <img
                  src={subject.referenceImage}
                  alt={`${subject.name} model reference`}
                  className="h-16 w-12 shrink-0 rounded-lg object-cover object-top"
                />
                <p className="text-[10px] leading-relaxed text-[var(--muted)]">
                  <span className="font-medium text-[var(--ink)]">Model reference included.</span> Face,
                  hair and build come from this {subject.name} reference image. Your product replaces
                  the clothing in it.
                </p>
              </div>
            ) : null}
          </Section>

          <Section title="Background" hint={background.name}>
            <div className="grid grid-cols-3 gap-1.5">
              {BACKGROUNDS.map((item) => (
                <button
                  key={item.id}
                  type="button"
                  title={item.name}
                  aria-pressed={backgroundId === item.id}
                  onClick={() => {
                    setBackgroundId(item.id);
                    setEditedPrompt(null);
                  }}
                  className={cn(
                    "relative h-14 overflow-hidden rounded-lg border text-left transition",
                    backgroundId === item.id
                      ? "border-[var(--accent)] ring-2 ring-[var(--ring)]"
                      : "border-[var(--border)] hover:border-[var(--border-strong)]",
                  )}
                >
                  <span className="absolute inset-0" style={{ background: item.swatch }} />
                  <span className="absolute inset-x-0 bottom-0 truncate bg-black/40 px-1.5 py-1 text-[8px] font-medium text-white">
                    {item.name}
                  </span>
                  {backgroundId === item.id ? (
                    <span className="absolute right-1 top-1 flex h-4 w-4 items-center justify-center rounded-full bg-white text-[var(--accent)]">
                      <Check className="h-2.5 w-2.5" />
                    </span>
                  ) : null}
                </button>
              ))}
            </div>
          </Section>

          <Section title="Pose and camera" hint={pose.name}>
            <div className="grid grid-cols-5 gap-1">
              {POSES.map((item) => (
                <button
                  key={item.id}
                  type="button"
                  title={item.name}
                  aria-pressed={poseId === item.id}
                  onClick={() => {
                    setPoseId(item.id);
                    setEditedPrompt(null);
                  }}
                  className={cn(
                    "flex flex-col items-center gap-1 rounded-lg border px-1 py-2 text-[8px] leading-tight transition",
                    poseId === item.id
                      ? "border-[var(--accent)] bg-[var(--accent-soft)] text-[var(--accent-strong)]"
                      : "border-transparent text-[var(--muted)] hover:bg-[var(--surface-2)]",
                  )}
                >
                  <svg viewBox="0 0 24 24" className="h-5 w-5" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round">
                    <path d={POSE_ICONS[item.id] ?? POSE_ICONS.editorial} />
                  </svg>
                  <span className="w-full truncate text-center">{item.name}</span>
                </button>
              ))}
            </div>
            <Field label="Lighting" className="mt-3">
              <Select
                value={lighting}
                onChange={(event) => {
                  setLighting(event.target.value);
                  setEditedPrompt(null);
                }}
              >
                {LIGHTING_OPTIONS.map((item) => (
                  <option key={item.id} value={item.id}>
                    {item.name}
                  </option>
                ))}
              </Select>
            </Field>
          </Section>

          <Section title="Output">
            <div className="space-y-3">
              <Field label="Image quality">
                <Segmented
                  options={QUALITY_OPTIONS.map((item) => ({ id: item.id, label: item.label }))}
                  value={quality}
                  onChange={(value) => {
                    setQuality(value);
                    setEditedPrompt(null);
                  }}
                />
              </Field>
              <Field label="Aspect ratio">
                <Segmented
                  options={ASPECT_OPTIONS.map((item) => ({ id: item.id, label: item.label, note: item.note }))}
                  value={aspect}
                  onChange={(value) => {
                    setAspect(value);
                    setEditedPrompt(null);
                  }}
                />
              </Field>
              <div className="flex items-center justify-between">
                <Label>Number of images</Label>
                <div className="flex items-center gap-2 rounded-lg border border-[var(--border-strong)] px-1">
                  <button
                    type="button"
                    aria-label="Fewer images"
                    onClick={() => setCount((value) => Math.max(1, value - 1))}
                    disabled={count <= 1}
                    className="flex h-7 w-7 items-center justify-center rounded text-[var(--muted)] hover:text-[var(--ink)] disabled:opacity-40"
                  >
                    <Minus className="h-3 w-3" />
                  </button>
                  <span className="w-4 text-center text-xs font-medium text-[var(--ink)]">{count}</span>
                  <button
                    type="button"
                    aria-label="More images"
                    onClick={() => setCount((value) => Math.min(4, value + 1))}
                    disabled={count >= 4}
                    className="flex h-7 w-7 items-center justify-center rounded text-[var(--muted)] hover:text-[var(--ink)] disabled:opacity-40"
                  >
                    <Plus className="h-3 w-3" />
                  </button>
                </div>
              </div>
            </div>
          </Section>

          {showOutfit ? (
            <Section title="Outfit type" hint="Fabric visualisation">
              <Field label="Designer outfit">
                <Select
                  value={outfitType}
                  onChange={(event) => {
                    setOutfitType(event.target.value);
                    setEditedPrompt(null);
                  }}
                >
                  {OUTFIT_TYPES.map((item) => (
                    <option key={item} value={item}>
                      {item}
                    </option>
                  ))}
                </Select>
              </Field>
            </Section>
          ) : null}

          <Section title="Product attributes" hint={`${filledAttributes} detected`}>
            <div className="rounded-xl bg-[var(--surface-2)] p-3">
              <p className="text-[10px] leading-relaxed text-[var(--muted)]">
                Optionally read the colours, border and pallu from the product image. Review each
                field; the model can be corrected before you generate.
              </p>
              <div className="mt-2.5 flex flex-wrap gap-1.5">
                <Button
                  size="sm"
                  variant="outline"
                  onClick={analyzeProduct}
                  disabled={analyzing || !productImages.length}
                  className="gap-1.5"
                >
                  {analyzing ? <Spinner className="h-3 w-3" /> : <ScanSearch className="h-3 w-3" />}
                  {analyzing ? "Analyzing…" : "Analyze product"}
                </Button>
                <Button
                  size="sm"
                  variant="ghost"
                  onClick={() => setAttributesOpen(true)}
                  className="gap-1.5"
                >
                  Edit fields
                </Button>
              </div>
              {analysis ? (
                <p className="mt-2 flex items-center gap-1 text-[9px] text-[var(--muted-2)]">
                  <CheckCircle2 className="h-3 w-3 text-emerald-600" />
                  Analyzed with {analysis.model} · {formatUsd(analysis.costUsd)} estimated vision cost
                </p>
              ) : null}
              {analysisError ? (
                <p className="mt-2 text-[9px] leading-relaxed text-[var(--danger)]">{analysisError}</p>
              ) : null}
            </div>
          </Section>

          <Section title="Extra instructions">
            <Textarea
              value={customInstructions}
              onChange={(event) => {
                setCustomInstructions(event.target.value);
                setEditedPrompt(null);
              }}
              placeholder="For example: show the pallu over the right shoulder, or add a matching blouse with a round neck."
              className="min-h-[76px] text-xs"
              maxLength={2000}
            />
          </Section>

          <div className="sticky bottom-0 border-t border-[var(--border)] bg-[var(--surface)]/95 p-4 backdrop-blur">
            {/* ── AI Provider Selector ───────────────────────────────────────── */}
            <div className="mb-3">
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
                      setConnectionRefresh((v) => v + 1);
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
            </div>
            <div className="mb-3 rounded-xl border border-[var(--border)] bg-[var(--surface-2)] p-3">
              <div className="flex items-center justify-between">
                <span className="text-[10px] font-semibold uppercase tracking-[0.16em] text-[var(--muted)]">
                  Estimated cost
                </span>
                <Badge variant="accent">Estimate</Badge>
              </div>
              <div className="mt-1 flex items-baseline gap-2">
                <span className="font-display text-2xl text-[var(--ink)]">
                  {formatUsd(estimate.breakdown.totalUsd)}
                </span>
                <span className="text-xs text-[var(--muted)]">≈ {formatInr(estimate.inr)}</span>
              </div>
              <p className="mt-0.5 text-[9px] text-[var(--muted-2)]">
                ≈ {formatInr(estimate.inrPerImage)} per image
              </p>
              <p className="mt-0.5 text-[10px] text-[var(--muted-2)]">
                {count} image{count > 1 ? "s" : ""} · {qualityOption.label} · {aspectOption.size} ·{" "}
                {imageModelLabel(activeModel)} · <code>{activeModel}</code>
              </p>
              <div className="mt-2 flex items-start justify-between gap-2 rounded-lg border border-[var(--border)] bg-[var(--surface)] px-2.5 py-2">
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
              <details className="mt-2 text-[10px] text-[var(--muted-2)]">
                <summary className="cursor-pointer select-none hover:text-[var(--muted)]">
                  Token estimate
                </summary>
                <p className="mt-1 leading-relaxed">
                  Text input ≈ {estimate.textInputTokens.toLocaleString()} tokens · image input ≈{" "}
                  {estimate.imageInputTokens.toLocaleString()} tokens · image output ≈{" "}
                  {estimate.outputTokens.toLocaleString()} tokens. The final cost uses the usage
                  values returned by {provider === "gemini" ? "Gemini" : "OpenAI"} for model {activeModel}.
                </p>
              </details>
            </div>

            <Button
              onClick={generate}
              disabled={generating || !canSubmitGeneration}
              className="w-full gap-2"
              size="lg"
            >
              {generating ? <Spinner /> : <Sparkles className="h-4 w-4" />}
              {generating
                ? "Generating…"
                : generationMode === "text"
                  ? "Generate from text"
                  : "Generate image"}
            </Button>
            {generateDisabledReason ? (
              <p className="mt-2 text-[10px] leading-relaxed text-[var(--muted-2)]">
                {generateDisabledReason}
              </p>
            ) : null}
            <div className="mt-2 flex items-center justify-between gap-2">
              <button
                type="button"
                onClick={() => {
                  setDraftPrompt(finalPrompt);
                  setPromptOpen(true);
                }}
                className="flex items-center gap-1 text-[10px] text-[var(--muted)] underline-offset-4 hover:text-[var(--ink)] hover:underline"
              >
                <FileText className="h-3 w-3" />
                Show final prompt
              </button>
              <span className="text-[9px] text-[var(--muted-2)]">
                {editedPrompt ? "Prompt edited" : "Prompt built automatically"}
              </span>
            </div>
            {errorMessage ? (
              <p className="mt-2 flex items-start gap-1.5 rounded-lg bg-[var(--danger)]/10 px-2.5 py-2 text-[10px] leading-relaxed text-[var(--danger)]">
                <AlertCircle className="mt-0.5 h-3 w-3 shrink-0" />
                {errorMessage}
              </p>
            ) : null}
          </div>
        </Card>

        {/* RIGHT: results */}
        <div className="min-w-0 w-full">
          {stage === "idle" && !result ? (
            <Card className="flex min-h-[620px] flex-col items-center justify-center px-6 py-16 text-center">
              <span className="flex h-14 w-14 items-center justify-center rounded-2xl bg-[var(--accent-soft)] text-[var(--accent-strong)]">
                <Images className="h-6 w-6" />
              </span>
              <h2 className="font-display mt-5 text-3xl text-[var(--ink)]">
                Your catalog image appears here.
              </h2>
              <p className="mt-2 max-w-sm text-sm leading-relaxed text-[var(--muted)]">
                {generationMode === "text"
                  ? "Choose a garment, template and look. The model creates a new catalog image from text."
                  : "One upload, one template and one click. The saree stays red; only the presentation changes."}
              </p>
              <div className="mt-8 grid w-full max-w-md gap-2 text-left">
                {[
                  [
                    "01",
                    generationMode === "text" ? "Choose the garment" : "Upload the product",
                    generationMode === "text"
                      ? "Choose a category and describe the design in extra instructions."
                      : "Use a clear, full view. Add a border close-up if you have one.",
                  ],
                  ["02", "Choose the look", "Template, model, background, pose, quality."],
                  ["03", "Generate", "The server writes the prompt and calls the image API."],
                ].map(([number, title, text]) => (
                  <div key={number} className="flex gap-3 rounded-xl border border-[var(--border)] bg-[var(--surface)] p-3">
                    <span className="font-display text-lg text-[var(--accent)]">{number}</span>
                    <div>
                      <p className="text-xs font-medium text-[var(--ink)]">{title}</p>
                      <p className="mt-0.5 text-[10px] leading-relaxed text-[var(--muted-2)]">{text}</p>
                    </div>
                  </div>
                ))}
              </div>
              <p className="mt-5 max-w-sm text-[10px] leading-relaxed text-[var(--muted-2)]">
                {AI_LABEL_NOTICE}
              </p>
            </Card>
          ) : null}

          {generating ? (
            <Card className="flex min-h-[620px] flex-col items-center justify-center px-6 py-16 text-center">
              <div className="relative flex h-16 w-16 items-center justify-center rounded-full border border-[var(--border)] bg-[var(--surface-2)]">
                <Spinner className="h-6 w-6 text-[var(--accent)]" />
              </div>
              <h2 className="font-display mt-5 text-3xl text-[var(--ink)]">
                Creating your photograph
              </h2>
              <p className="mt-2 max-w-sm text-sm leading-relaxed text-[var(--muted)]">
                {generationMode === "text"
                  ? "OpenAI is creating an image from the text prompt. Keep this tab open."
                  : "OpenAI is editing the reference image. This usually takes 30–120 seconds. Keep this tab open."}
              </p>
              <div className="mt-7 w-full max-w-xs space-y-2 text-left">
                {[
                  { label: "Prompt prepared from template", state: "done" },
                  {
                    label:
                      generationMode === "text"
                        ? "Preparing text-only request"
                        : "Product references labeled",
                    state: "done",
                  },
                  { label: "Generating image with OpenAI", state: "active" },
                  { label: "Saving result to the studio", state: "pending" },
                ].map((step) => (
                  <div key={step.label} className="flex items-center gap-2.5 text-[11px]">
                    {step.state === "done" ? (
                      <CheckCircle2 className="h-3.5 w-3.5 text-emerald-600" />
                    ) : step.state === "active" ? (
                      <Spinner className="h-3.5 w-3.5 text-[var(--accent)]" />
                    ) : (
                      <span className="h-3 w-3 rounded-full border border-[var(--border-strong)]" />
                    )}
                    <span className={step.state === "pending" ? "text-[var(--muted-2)]" : "text-[var(--muted)]"}>
                      {step.label}
                    </span>
                  </div>
                ))}
              </div>
              <p className="mt-6 max-w-xs text-[10px] leading-relaxed text-[var(--muted-2)]">
                {generationProgressMessage ||
                  "No percentage is shown because the image API does not report progress."}
              </p>
            </Card>
          ) : null}

          {stage === "failed" && !result ? (
            <Card className="flex min-h-[620px] flex-col items-center justify-center px-6 py-16 text-center">
              <span className="flex h-14 w-14 items-center justify-center rounded-2xl bg-[var(--danger)]/10 text-[var(--danger)]">
                <AlertCircle className="h-6 w-6" />
              </span>
              <h2 className="font-display mt-5 text-3xl text-[var(--ink)]">The generation failed</h2>
              <p className="mt-2 max-w-md text-sm leading-relaxed text-[var(--muted)]">
                {actionError || "The image service did not return an image."}
              </p>
              <div className="mt-6 flex flex-wrap justify-center gap-2">
                <Button onClick={generate} className="gap-2">
                  <RefreshCw className="h-4 w-4" />
                  Try again
                </Button>
                <Link href="/usage" className={buttonVariants({ variant: "outline" })}>
                  Check usage
                </Link>
              </div>
              <p className="mt-5 max-w-sm text-[10px] leading-relaxed text-[var(--muted-2)]">
                Only explicit temporary rate limits are retried once. Other failures are not
                retried automatically because the request may have produced a billable image.
              </p>
            </Card>
          ) : null}

          {result ? (
            <Card className="overflow-hidden animate-float-in">
              <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[var(--border)] px-4 py-3">
                <div>
                  <p className="text-sm font-medium text-[var(--ink)]">
                    {result.status === "completed" ? "Generated result" : "Previous result"}
                  </p>
                  <p className="text-[10px] text-[var(--muted-2)]">
                    {formatDateTime(result.createdAt)} · {result.settings.templateName}
                  </p>
                </div>
                <div className="flex items-center gap-1.5">
                  <Badge variant="accent">AI image</Badge>
                  {result.saved ? <Badge variant="success">Saved</Badge> : null}
                  {result.reviewed ? <Badge variant="success">Reviewed</Badge> : null}
                </div>
              </div>

              <div className={cn("bg-[var(--surface-2)]", compare ? "p-3" : "")}>
                {compare && result.originalImageUrl ? (
                  <div className="grid grid-cols-2 gap-2">
                    <div>
                      <div className="mb-1 flex items-center justify-between px-1">
                        <span className="text-[9px] uppercase tracking-[0.15em] text-[var(--muted)]">
                          Product reference
                        </span>
                      </div>
                      <div className="overflow-hidden rounded-xl border border-[var(--border)] bg-[var(--surface)]">
                        <img
                          src={result.originalImageUrl}
                          alt="Original product"
                          className="aspect-[4/5] w-full object-contain"
                        />
                      </div>
                    </div>
                    <div>
                      <div className="mb-1 flex items-center justify-between px-1">
                        <span className="text-[9px] uppercase tracking-[0.15em] text-[var(--accent)]">
                          Generated
                        </span>
                      </div>
                      <div className="overflow-hidden rounded-xl border border-[var(--border)] bg-[var(--surface)]">
                        <img
                          src={selectedImage}
                          alt="Generated fashion photograph"
                          className="aspect-[4/5] w-full object-contain"
                        />
                      </div>
                    </div>
                  </div>
                ) : (
                  <button
                    type="button"
                    onClick={() => setFullscreen(true)}
                    className="group relative block w-full cursor-zoom-in"
                    aria-label="Open full-screen preview"
                  >
                    <img
                      src={selectedImage}
                      alt="Generated fashion photograph"
                      className={cn("w-full bg-[var(--surface-2)] object-contain", resultAspect)}
                    />
                    <span className="absolute right-3 top-3 flex items-center gap-1 rounded-full bg-black/55 px-2.5 py-1 text-[10px] text-white opacity-0 backdrop-blur transition group-hover:opacity-100">
                      <Maximize2 className="h-3 w-3" />
                      Full screen
                    </span>
                    <span className="absolute left-3 top-3 rounded-full bg-black/50 px-2 py-0.5 text-[9px] uppercase tracking-[0.14em] text-white backdrop-blur">
                      AI generated
                    </span>
                  </button>
                )}
              </div>

              {result.generatedImageUrls.length > 1 ? (
                <div className="flex gap-2 overflow-x-auto border-b border-[var(--border)] px-4 py-3">
                  {result.generatedImageUrls.map((url, index) => (
                    <button
                      key={url}
                      type="button"
                      onClick={() => setActiveIndex(index)}
                      className={cn(
                        "h-16 w-12 shrink-0 overflow-hidden rounded-lg border-2 transition",
                        activeIndex === index
                          ? "border-[var(--accent)]"
                          : "border-transparent opacity-70 hover:opacity-100",
                      )}
                    >
                      <img src={url} alt="" className="h-full w-full object-cover" />
                    </button>
                  ))}
                </div>
              ) : null}

              <div className="p-4">
                <div className="grid grid-cols-2 gap-2 sm:grid-cols-3">
                  <Button variant="outline" size="sm" onClick={downloadImage} className="gap-1.5">
                    <Download className="h-3.5 w-3.5" />
                    Download
                  </Button>
                  <Button variant="outline" size="sm" onClick={() => setFullscreen(true)} className="gap-1.5">
                    <Maximize2 className="h-3.5 w-3.5" />
                    Preview
                  </Button>
                  {result.originalImageUrl ? (
                    <Button
                      variant={compare ? "default" : "outline"}
                      size="sm"
                      onClick={() => setCompare((value) => !value)}
                      className="gap-1.5"
                    >
                      <ArrowLeftRight className="h-3.5 w-3.5" />
                      Compare
                    </Button>
                  ) : null}
                  <Button
                    variant="outline"
                    size="sm"
                    onClick={() => updateGeneration({ saved: !result.saved })}
                    className="gap-1.5"
                  >
                    {result.saved ? (
                      <BookmarkCheck className="h-3.5 w-3.5 text-[var(--accent)]" />
                    ) : (
                      <Bookmark className="h-3.5 w-3.5" />
                    )}
                    {result.saved ? "Saved" : "Save"}
                  </Button>
                  <Button variant="outline" size="sm" onClick={generate} disabled={generating} className="gap-1.5">
                    <RefreshCw className="h-3.5 w-3.5" />
                    Regenerate
                  </Button>
                  <Button
                    variant="outline"
                    size="sm"
                    onClick={() => copyText(result.prompt)}
                    className="gap-1.5"
                  >
                    {copied ? <Check className="h-3.5 w-3.5 text-emerald-600" /> : <Copy className="h-3.5 w-3.5" />}
                    {copied ? "Copied" : "Copy prompt"}
                  </Button>
                </div>

                <dl className="mt-4 grid grid-cols-2 gap-x-4 gap-y-2 border-t border-[var(--border)] pt-4 text-[10px] sm:grid-cols-3">
                  {[
                    ["Model", result.settings.subjectName ?? "—"],
                    ["Background", result.settings.backgroundName ?? "—"],
                    ["Pose", result.settings.poseName ?? "—"],
                    ["Quality", result.settings.qualityLabel],
                    ["Size", result.settings.size],
                    ["Duration", `${(result.durationMs / 1000).toFixed(1)}s`],
                    [
                      "Cost",
                      result.costUsd
                        ? `${formatUsd(result.costUsd)} · ${formatInr(result.costInr)}`
                        : result.estimatedCostUsd
                          ? `${formatUsd(result.estimatedCostUsd)} estimate`
                          : "—",
                    ],
                    [
                      "Tokens",
                      result.usage.totalTokens
                        ? result.usage.totalTokens.toLocaleString()
                        : "Not reported",
                    ],
                    ["Images", String(result.generatedImageUrls.length)],
                  ].map(([label, value]) => (
                    <div key={label}>
                      <dt className="uppercase tracking-[0.14em] text-[var(--muted-2)]">{label}</dt>
                      <dd className="mt-0.5 truncate text-[var(--muted)]" title={value}>
                        {value}
                      </dd>
                    </div>
                  ))}
                </dl>

                {result.warning ? (
                  <p className="mt-4 flex items-start gap-1.5 rounded-xl bg-amber-500/10 px-3 py-2 text-[10px] leading-relaxed text-amber-700 dark:text-amber-300">
                    <Info className="mt-0.5 h-3 w-3 shrink-0" />
                    {result.warning}
                  </p>
                ) : null}

                <div className="mt-4 rounded-xl border border-[var(--border)] bg-[var(--surface-2)]/60 p-3">
                  <div className="flex items-start gap-2">
                    <ShieldCheck className="mt-0.5 h-4 w-4 shrink-0 text-[var(--accent)]" />
                    <div>
                      <p className="text-[11px] font-medium text-[var(--ink)]">
                        Review before publishing
                      </p>
                      <p className="mt-0.5 text-[10px] leading-relaxed text-[var(--muted)]">
                        {AI_LABEL_NOTICE}
                      </p>
                      <div className="mt-2 flex flex-wrap gap-1.5">
                        <Button
                          size="sm"
                          variant={result.reviewed ? "outline" : "secondary"}
                          className="h-7 gap-1.5 text-[10px]"
                          onClick={() => updateGeneration({ reviewed: !result.reviewed })}
                        >
                          {result.reviewed ? <Check className="h-3 w-3" /> : null}
                          {result.reviewed ? "Reviewed" : "Mark as reviewed"}
                        </Button>
                        {!result.saved ? (
                          <Button
                            size="sm"
                            variant="ghost"
                            className="h-7 gap-1.5 text-[10px]"
                            onClick={() => updateGeneration({ saved: true })}
                          >
                            <Bookmark className="h-3 w-3" />
                            Save to gallery
                          </Button>
                        ) : null}
                      </div>
                    </div>
                  </div>
                </div>

                <details className="mt-4 rounded-xl border border-[var(--border)]">
                  <summary className="flex cursor-pointer items-center justify-between px-3 py-2.5 text-[11px] text-[var(--muted)]">
                    <span className="flex items-center gap-1.5">
                      <FileText className="h-3.5 w-3.5" />
                      Final prompt used
                    </span>
                    <span className="flex items-center gap-2">
                      <button
                        type="button"
                        onClick={(event) => {
                          event.preventDefault();
                          copyText(result.prompt);
                        }}
                        className="text-[10px] text-[var(--accent)] hover:underline"
                      >
                        Copy
                      </button>
                    </span>
                  </summary>
                  <pre className="max-h-72 overflow-y-auto whitespace-pre-wrap border-t border-[var(--border)] px-3 py-3 text-[10px] leading-relaxed text-[var(--muted)]">
                    {result.prompt}
                  </pre>
                </details>
              </div>
            </Card>
          ) : null}

          {!result && !generating && stage !== "failed" && stage !== "idle" ? (
            <Card className="p-6 text-xs text-[var(--muted)]">Waiting for the result…</Card>
          ) : null}

          {result ? (
            <div className="mt-3 flex flex-wrap items-center justify-between gap-2 px-1">
              <p className="text-[10px] text-[var(--muted-2)]">
                Need a different look? Change a setting and generate again.
              </p>
              <div className="flex gap-2">
                <Link
                  href="/gallery"
                  className={cn(buttonVariants({ variant: "ghost", size: "sm" }), "h-7 text-[10px]")}
                >
                  Gallery
                </Link>
                <Link
                  href={`/history?open=${result.id}`}
                  className={cn(buttonVariants({ variant: "ghost", size: "sm" }), "h-7 text-[10px]")}
                >
                  Open in history
                </Link>
              </div>
            </div>
          ) : null}
        </div>
      </div>

      <Dialog
        open={attributesOpen}
        onClose={() => setAttributesOpen(false)}
        title="Product attributes"
        description="These fields guide the prompt. Correct anything the image or the analysis got wrong."
        size="lg"
        footer={
          <>
            <Button
              variant="ghost"
              size="sm"
              onClick={() => {
                setAttributes({});
                setEditedPrompt(null);
              }}
            >
              Clear all
            </Button>
            <Button size="sm" onClick={() => setAttributesOpen(false)}>
              Use these attributes
            </Button>
          </>
        }
      >
        <div className="grid gap-3 sm:grid-cols-2">
          {ATTRIBUTE_FIELDS.map((field) => (
            <Field key={field.key} label={field.label}>
              <Input
                value={attributes[field.key] ?? ""}
                placeholder={field.placeholder}
                onChange={(event) => {
                  setAttributes((previous) => ({ ...previous, [field.key]: event.target.value }));
                  setEditedPrompt(null);
                }}
              />
            </Field>
          ))}
        </div>
        <p className="mt-4 flex items-start gap-1.5 text-[10px] leading-relaxed text-[var(--muted-2)]">
          <Info className="mt-0.5 h-3 w-3 shrink-0" />
          Leave a field empty when it cannot be seen. The app does not guess fabric composition.
        </p>
      </Dialog>

      <Dialog
        open={promptOpen}
        onClose={() => setPromptOpen(false)}
        title="Final prompt"
        description="This is the exact text sent with the reference images. You can edit it."
        size="lg"
        footer={
          <>
            <Button
              variant="ghost"
              size="sm"
              className="gap-1.5"
              onClick={() => {
                setDraftPrompt(prompt);
                setEditedPrompt(null);
              }}
            >
              <RotateCcw className="h-3.5 w-3.5" />
              Use generated prompt
            </Button>
            <Button
              variant="outline"
              size="sm"
              className="gap-1.5"
              onClick={() => copyText(draftPrompt)}
            >
              <Copy className="h-3.5 w-3.5" />
              Copy
            </Button>
            <Button
              size="sm"
              onClick={() => {
                setEditedPrompt(draftPrompt);
                setPromptOpen(false);
              }}
            >
              Use this prompt
            </Button>
          </>
        }
      >
        <Textarea
          value={draftPrompt}
          onChange={(event) => setDraftPrompt(event.target.value)}
          className="min-h-[360px] font-mono text-[11px] leading-relaxed"
          spellCheck={false}
        />
        <div className="mt-2 flex items-center justify-between text-[10px] text-[var(--muted-2)]">
          <span>{draftPrompt.length.toLocaleString()} characters</span>
          <span>Product fidelity instructions are kept on save.</span>
        </div>
      </Dialog>

      <Dialog
        open={fullscreen}
        onClose={() => setFullscreen(false)}
        title="Generated preview"
        description={result ? `${result.settings.templateName} · ${result.settings.size}` : undefined}
        size="xl"
        footer={
          <>
            <Button variant="outline" size="sm" onClick={downloadImage} className="gap-1.5">
              <Download className="h-3.5 w-3.5" />
              Download
            </Button>
            <Button size="sm" onClick={() => setFullscreen(false)}>
              Close
            </Button>
          </>
        }
      >
        {selectedImage ? (
          <div className="overflow-hidden rounded-2xl bg-[var(--surface-2)]">
            <img src={selectedImage} alt="Generated fashion photograph" className="max-h-[70vh] w-full object-contain" />
          </div>
        ) : null}
      </Dialog>
    </div>
  );
}
