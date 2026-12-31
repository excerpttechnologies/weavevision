/* eslint-disable @next/next/no-img-element */
"use client";

import { useMemo, useState } from "react";
import Link from "next/link";
import {
  AlertCircle,
  ArrowLeftRight,
  Bookmark,
  BookmarkCheck,
  Check,
  Download,
  Images,
  Info,
  Maximize2,
  RefreshCw,
  Search,
  ShieldCheck,
  Trash2,
} from "lucide-react";
import { PageHeader } from "@/components/page-header";
import { Badge } from "@/components/ui/badge";
import { Button, buttonVariants } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Dialog } from "@/components/ui/dialog";
import { Input, Select } from "@/components/ui/input";
import { Spinner } from "@/components/ui/spinner";
import { formatInr, formatUsd } from "@/lib/pricing";
import type { GenerationRecord, TemplateRecord } from "@/lib/types";
import { cn, formatDateTime, truncate } from "@/lib/utils";

export function GenerationLibrary({
  initialGenerations,
  templates,
  savedOnly,
  openId,
  title,
  description,
}: {
  initialGenerations: GenerationRecord[];
  templates: TemplateRecord[];
  savedOnly: boolean;
  openId?: string;
  title: string;
  description: string;
}) {
  const [items, setItems] = useState(initialGenerations);
  const [query, setQuery] = useState("");
  const [templateFilter, setTemplateFilter] = useState("");
  const [statusFilter, setStatusFilter] = useState("");
  const [reviewFilter, setReviewFilter] = useState("");
  const [selectedId, setSelectedId] = useState<string | null>(openId ?? null);
  const [activeIndex, setActiveIndex] = useState(0);
  const [compare, setCompare] = useState(false);
  const [busy, setBusy] = useState("");
  const [error, setError] = useState("");
  const [refreshing, setRefreshing] = useState(false);

  const selected = items.find((item) => item.id === selectedId) ?? null;

  const filtered = useMemo(() => {
    const term = query.toLowerCase().trim();
    return items.filter((item) => {
      if (savedOnly && !item.saved) return false;
      if (templateFilter && item.templateId !== templateFilter) return false;
      if (statusFilter && item.status !== statusFilter) return false;
      if (reviewFilter === "pending" && item.reviewed) return false;
      if (reviewFilter === "reviewed" && !item.reviewed) return false;
      if (!term) return true;
      return [
        item.prompt,
        item.settings.templateName,
        item.settings.subjectName,
        item.settings.backgroundName,
        item.attributes?.primaryColor,
        item.attributes?.borderColor,
      ]
        .filter(Boolean)
        .join(" ")
        .toLowerCase()
        .includes(term);
    });
  }, [items, query, templateFilter, statusFilter, reviewFilter, savedOnly]);

  async function refresh() {
    setRefreshing(true);
    setError("");
    try {
      const response = await fetch(`/api/images/history?saved=${savedOnly}&limit=100`);
      const data = (await response.json()) as { generations?: GenerationRecord[]; error?: string };
      if (!response.ok || !data.generations) {
        throw new Error(data.error ?? "History could not be loaded.");
      }
      setItems(data.generations);
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "History could not be loaded.");
    } finally {
      setRefreshing(false);
    }
  }

  function updateItem(next: GenerationRecord) {
    setItems((previous) => previous.map((item) => (item.id === next.id ? next : item)));
  }

  async function patch(id: string, patchBody: { saved?: boolean; reviewed?: boolean }) {
    setBusy(id);
    setError("");
    try {
      const response = await fetch(`/api/images/${id}`, {
        method: "PATCH",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(patchBody),
      });
      const data = (await response.json()) as { generation?: GenerationRecord; error?: string };
      if (!response.ok || !data.generation) throw new Error(data.error ?? "The change failed.");
      updateItem(data.generation);
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "The change failed.");
    } finally {
      setBusy("");
    }
  }

  async function remove(id: string) {
    if (!window.confirm("Delete this generation and its stored images?")) return;
    setBusy(id);
    setError("");
    try {
      const response = await fetch(`/api/images/${id}`, { method: "DELETE" });
      const data = (await response.json()) as { error?: string };
      if (!response.ok) throw new Error(data.error ?? "The generation could not be deleted.");
      setItems((previous) => previous.filter((item) => item.id !== id));
      if (selectedId === id) setSelectedId(null);
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "The generation could not be deleted.");
    } finally {
      setBusy("");
    }
  }

  async function download(url: string, index: number) {
    try {
      const response = await fetch(url);
      if (!response.ok) throw new Error("download failed");
      const blob = await response.blob();
      const link = document.createElement("a");
      link.href = URL.createObjectURL(blob);
      link.download = `weavevision-${selected?.id.slice(0, 8) ?? "image"}-${index + 1}.jpg`;
      document.body.appendChild(link);
      link.click();
      link.remove();
      URL.revokeObjectURL(link.href);
    } catch {
      window.open(url, "_blank", "noopener,noreferrer");
    }
  }

  const selectedImage = selected?.generatedImageUrls[activeIndex] ?? selected?.generatedImageUrls[0] ?? "";

  return (
    <div>
      <PageHeader
        eyebrow={savedOnly ? "Approved workspace" : "Audit trail"}
        title={title}
        description={description}
        actions={
          <>
            <Button
              variant="outline"
              size="sm"
              onClick={refresh}
              disabled={refreshing}
              className="gap-1.5"
            >
              {refreshing ? <Spinner /> : <RefreshCw className="h-3.5 w-3.5" />}
              Refresh
            </Button>
            <Link href="/generate" className={cn(buttonVariants({ size: "sm" }), "gap-1.5")}>
              New generation
            </Link>
          </>
        }
      />

      {error ? (
        <div className="mb-4 flex items-start gap-2 rounded-xl bg-[var(--danger)]/10 px-4 py-3 text-xs text-[var(--danger)]">
          <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" />
          {error}
        </div>
      ) : null}

      <div className="mb-5 flex flex-wrap items-center gap-2">
        <div className="relative min-w-[220px] flex-1 sm:max-w-xs">
          <Search className="absolute left-3 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-[var(--muted-2)]" />
          <Input
            value={query}
            onChange={(event) => setQuery(event.target.value)}
            placeholder="Search prompt, colour or template"
            className="h-9 pl-9 text-xs"
          />
        </div>
        <Select
          value={templateFilter}
          onChange={(event) => setTemplateFilter(event.target.value)}
          className="h-9 w-auto min-w-[160px] text-xs"
        >
          <option value="">All templates</option>
          {templates.map((template) => (
            <option key={template.id} value={template.id}>
              {template.name}
            </option>
          ))}
        </Select>
        {savedOnly ? (
          <Select
            value={reviewFilter}
            onChange={(event) => setReviewFilter(event.target.value)}
            className="h-9 w-auto min-w-[150px] text-xs"
          >
            <option value="">All review states</option>
            <option value="pending">Needs review</option>
            <option value="reviewed">Reviewed</option>
          </Select>
        ) : (
          <Select
            value={statusFilter}
            onChange={(event) => setStatusFilter(event.target.value)}
            className="h-9 w-auto min-w-[140px] text-xs"
          >
            <option value="">All statuses</option>
            <option value="completed">Completed</option>
            <option value="failed">Failed</option>
            <option value="generating">Generating</option>
          </Select>
        )}
        <span className="ml-auto text-[10px] uppercase tracking-[0.14em] text-[var(--muted-2)]">
          {filtered.length} item{filtered.length === 1 ? "" : "s"}
        </span>
      </div>

      {filtered.length === 0 ? (
        <Card className="flex flex-col items-center justify-center px-6 py-20 text-center">
          <span className="flex h-12 w-12 items-center justify-center rounded-full bg-[var(--accent-soft)] text-[var(--accent-strong)]">
            <Images className="h-5 w-5" />
          </span>
          <p className="font-display mt-4 text-2xl text-[var(--ink)]">
            {savedOnly ? "The gallery is empty." : "No generations yet."}
          </p>
          <p className="mt-1 max-w-xs text-sm text-[var(--muted)]">
            Save a generated result to the gallery, or create a new catalog image.
          </p>
          <Link href="/generate" className={cn(buttonVariants({ size: "sm" }), "mt-5")}>
            Open the studio
          </Link>
        </Card>
      ) : (
        <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3 2xl:grid-cols-4">
          {filtered.map((item) => (
            <Card key={item.id} className="group overflow-hidden">
              <button
                type="button"
                onClick={() => {
                  setSelectedId(item.id);
                  setActiveIndex(0);
                  setCompare(false);
                }}
                className="relative block w-full overflow-hidden bg-[var(--surface-2)]"
              >
                {item.generatedImageUrls[0] ? (
                  <img
                    src={item.generatedImageUrls[0]}
                    alt="Generated fashion photograph"
                    className="aspect-[4/5] w-full object-cover transition duration-500 group-hover:scale-[1.02]"
                  />
                ) : (
                  <div className="flex aspect-[4/5] w-full items-center justify-center text-[var(--muted-2)]">
                    <AlertCircle className="h-6 w-6" />
                  </div>
                )}
                <span className="absolute left-2 top-2 rounded-full bg-black/55 px-2 py-0.5 text-[8px] uppercase tracking-[0.14em] text-white backdrop-blur">
                  AI
                </span>
                <span className="absolute right-2 top-2 flex gap-1">
                  {item.saved ? (
                    <span className="flex h-5 w-5 items-center justify-center rounded-full bg-white/90 text-[var(--accent)]">
                      <BookmarkCheck className="h-2.5 w-2.5" />
                    </span>
                  ) : null}
                  {item.reviewed ? (
                    <span className="flex h-5 w-5 items-center justify-center rounded-full bg-white/90 text-emerald-600">
                      <Check className="h-2.5 w-2.5" />
                    </span>
                  ) : null}
                </span>
                <span className="absolute right-2 bottom-2 rounded-full bg-black/55 px-2 py-0.5 text-[9px] text-white opacity-0 backdrop-blur transition group-hover:opacity-100">
                  <Maximize2 className="inline h-2.5 w-2.5" /> Preview
                </span>
              </button>
              <div className="p-3.5">
                <div className="flex items-start justify-between gap-2">
                  <div className="min-w-0">
                    <p className="truncate text-xs font-medium text-[var(--ink)]">
                      {item.settings.templateName}
                    </p>
                    <p className="mt-0.5 truncate text-[10px] text-[var(--muted-2)]">
                      {item.settings.subjectName} · {item.settings.backgroundName}
                    </p>
                  </div>
                  <Badge variant={item.status === "completed" ? "success" : item.status === "failed" ? "danger" : "warning"}>
                    {item.status}
                  </Badge>
                </div>
                <p className="mt-2 line-clamp-2 text-[10px] leading-relaxed text-[var(--muted-2)]">
                  {truncate(item.prompt, 110)}
                </p>
                <div className="mt-2 flex items-center justify-between text-[9px] uppercase tracking-[0.12em] text-[var(--muted-2)]">
                  <span>{formatDateTime(item.createdAt)}</span>
                  <span>{item.costUsd ? formatUsd(item.costUsd) : "—"}</span>
                </div>
                <div className="mt-2.5 flex items-center gap-1">
                  <Button
                    size="sm"
                    variant="ghost"
                    className="h-7 flex-1 gap-1 text-[10px]"
                    onClick={() => {
                      setSelectedId(item.id);
                      setActiveIndex(0);
                    }}
                  >
                    View
                  </Button>
                  <Button
                    size="sm"
                    variant="ghost"
                    className="h-7 gap-1 px-2 text-[10px]"
                    onClick={() => patch(item.id, { saved: !item.saved })}
                    disabled={busy === item.id}
                    aria-label={item.saved ? "Remove from gallery" : "Save to gallery"}
                  >
                    {item.saved ? <BookmarkCheck className="h-3 w-3" /> : <Bookmark className="h-3 w-3" />}
                  </Button>
                  <Button
                    size="sm"
                    variant="ghost"
                    className="h-7 gap-1 px-2 text-[10px] text-[var(--danger)]"
                    onClick={() => remove(item.id)}
                    disabled={busy === item.id}
                    aria-label="Delete generation"
                  >
                    <Trash2 className="h-3 w-3" />
                  </Button>
                </div>
              </div>
            </Card>
          ))}
        </div>
      )}

      <Dialog
        open={Boolean(selected)}
        onClose={() => setSelectedId(null)}
        title={selected?.settings.templateName ?? "Generation"}
        description={selected ? formatDateTime(selected.createdAt) : undefined}
        size="xl"
        footer={
          selected ? (
            <>
              <Button
                size="sm"
                variant="outline"
                className="gap-1.5"
                onClick={() => patch(selected.id, { reviewed: !selected.reviewed })}
                disabled={busy === selected.id}
              >
                <ShieldCheck className="h-3.5 w-3.5" />
                {selected.reviewed ? "Reviewed" : "Mark reviewed"}
              </Button>
              <Button
                size="sm"
                variant="outline"
                className="gap-1.5"
                onClick={() => patch(selected.id, { saved: !selected.saved })}
                disabled={busy === selected.id}
              >
                {selected.saved ? <BookmarkCheck className="h-3.5 w-3.5" /> : <Bookmark className="h-3.5 w-3.5" />}
                {selected.saved ? "Saved" : "Save to gallery"}
              </Button>
              <Button
                size="sm"
                variant="outline"
                className="gap-1.5"
                onClick={() => download(selectedImage, activeIndex)}
                disabled={!selectedImage}
              >
                <Download className="h-3.5 w-3.5" />
                Download
              </Button>
              <Link
                href={`/generate?reuse=${selected.id}`}
                className={cn(buttonVariants({ size: "sm" }), "gap-1.5")}
              >
                <RefreshCw className="h-3.5 w-3.5" />
                Reuse settings
              </Link>
            </>
          ) : null
        }
      >
        {selected ? (
          <div className="grid gap-5 lg:grid-cols-[1.25fr_1fr]">
            <div>
              {compare && selected.originalImageUrl ? (
                <div className="grid grid-cols-2 gap-2">
                  <div className="overflow-hidden rounded-xl border border-[var(--border)] bg-[var(--surface-2)]">
                    <img src={selected.originalImageUrl} alt="Original" className="aspect-[4/5] w-full object-contain" />
                    <p className="border-t border-[var(--border)] px-2 py-1 text-center text-[9px] uppercase tracking-widest text-[var(--muted-2)]">
                      Original
                    </p>
                  </div>
                  <div className="overflow-hidden rounded-xl border border-[var(--border)] bg-[var(--surface-2)]">
                    <img src={selectedImage} alt="Generated" className="aspect-[4/5] w-full object-contain" />
                    <p className="border-t border-[var(--border)] px-2 py-1 text-center text-[9px] uppercase tracking-widest text-[var(--accent)]">
                      Generated
                    </p>
                  </div>
                </div>
              ) : (
                <div className="overflow-hidden rounded-xl bg-[var(--surface-2)]">
                  <img src={selectedImage} alt="Generated fashion photograph" className="max-h-[65vh] w-full object-contain" />
                </div>
              )}
              {selected.generatedImageUrls.length > 1 ? (
                <div className="mt-2 flex gap-2 overflow-x-auto">
                  {selected.generatedImageUrls.map((url, index) => (
                    <button
                      key={url}
                      type="button"
                      onClick={() => setActiveIndex(index)}
                      className={cn(
                        "h-14 w-11 shrink-0 overflow-hidden rounded-md border-2",
                        index === activeIndex ? "border-[var(--accent)]" : "border-transparent opacity-70",
                      )}
                    >
                      <img src={url} alt="" className="h-full w-full object-cover" />
                    </button>
                  ))}
                </div>
              ) : null}
              <div className="mt-2 flex gap-2">
                {selected.originalImageUrl ? (
                  <Button
                    size="sm"
                    variant="outline"
                    className="h-8 gap-1.5 text-[10px]"
                    onClick={() => setCompare((value) => !value)}
                  >
                    <ArrowLeftRight className="h-3 w-3" />
                    {compare ? "Single view" : "Compare"}
                  </Button>
                ) : null}
                <Button
                  size="sm"
                  variant="outline"
                  className="h-8 gap-1.5 text-[10px]"
                  onClick={() => download(selectedImage, activeIndex)}
                >
                  <Download className="h-3 w-3" />
                  Download image
                </Button>
              </div>
            </div>

            <div className="min-w-0">
              <div className="flex flex-wrap gap-1.5">
                <Badge variant="accent">AI image</Badge>
                <Badge variant={selected.status === "completed" ? "success" : "danger"}>{selected.status}</Badge>
                {selected.saved ? <Badge variant="success">Saved</Badge> : null}
                {selected.reviewed ? <Badge variant="success">Reviewed</Badge> : null}
              </div>

              <dl className="mt-4 grid grid-cols-2 gap-x-4 gap-y-2.5 text-[10px]">
                {[
                  ["Provider", selected.provider ? (selected.provider === "gemini" ? "Google Gemini" : "OpenAI") : "OpenAI"],
                  ["Model", selected.settings.subjectName],
                  ["Background", selected.settings.backgroundName],
                  ["Pose", selected.settings.poseName],
                  ["Lighting", selected.settings.lighting],
                  ["Quality", selected.settings.qualityLabel],
                  ["Size", selected.settings.size],
                  ["Images", String(selected.generatedImageUrls.length)],
                  ["Duration", `${(selected.durationMs / 1000).toFixed(1)}s`],
                  ["API model", selected.model],
                  ["Total tokens", selected.usage.totalTokens?.toLocaleString() ?? "Not reported"],
                  ["Actual cost", selected.costUsd ? formatUsd(selected.costUsd) : "—"],
                  ["Cost in INR", selected.costInr ? formatInr(selected.costInr) : "—"],
                  ["Estimate before", formatUsd(selected.estimatedCostUsd)],
                ].map(([label, value], index) => (
                  <div key={`${label}-${index}`}>
                    <dt className="uppercase tracking-[0.14em] text-[var(--muted-2)]">{label}</dt>
                    <dd className="mt-0.5 break-words text-[var(--muted)]">{value || "—"}</dd>
                  </div>
                ))}
              </dl>

              {selected.error ? (
                <p className="mt-4 flex items-start gap-1.5 rounded-xl bg-[var(--danger)]/10 px-3 py-2 text-[10px] leading-relaxed text-[var(--danger)]">
                  <AlertCircle className="mt-0.5 h-3 w-3 shrink-0" />
                  {selected.error}
                </p>
              ) : null}
              {selected.warning ? (
                <p className="mt-4 flex items-start gap-1.5 rounded-xl bg-amber-500/10 px-3 py-2 text-[10px] leading-relaxed text-amber-700 dark:text-amber-300">
                  <Info className="mt-0.5 h-3 w-3 shrink-0" />
                  {selected.warning}
                </p>
              ) : null}

              <details className="mt-4 rounded-xl border border-[var(--border)]">
                <summary className="cursor-pointer px-3 py-2.5 text-[11px] text-[var(--muted)]">
                  Prompt used
                </summary>
                <pre className="max-h-64 overflow-y-auto whitespace-pre-wrap border-t border-[var(--border)] px-3 py-3 text-[10px] leading-relaxed text-[var(--muted)]">
                  {selected.prompt}
                </pre>
              </details>

              <p className="mt-4 rounded-xl bg-[var(--surface-2)] px-3 py-2.5 text-[10px] leading-relaxed text-[var(--muted-2)]">
                AI-generated visualization. Review the actual textile against the product before you
                publish this image as a catalog photograph.
              </p>

              <Button
                size="sm"
                variant="ghost"
                className="mt-3 h-7 gap-1 px-2 text-[10px] text-[var(--danger)]"
                onClick={() => remove(selected.id)}
                disabled={busy === selected.id}
              >
                <Trash2 className="h-3 w-3" />
                Delete generation
              </Button>
            </div>
          </div>
        ) : null}
      </Dialog>
    </div>
  );
}
