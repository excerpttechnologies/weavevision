"use client";

import { useMemo, useState } from "react";
import Link from "next/link";
import { Pencil } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input, Select } from "@/components/ui/input";
import {
  CATALOG_PRODUCT_KIND_LABELS,
  ERP_MATCH_BADGE_VARIANT,
  ERP_MATCH_STATUS_LABELS,
  type CatalogFolderSummary,
} from "@/lib/catalog-automation";
import type {
  BulkItem,
  BulkItemStatus,
  BulkJobRecord,
  CatalogProductStatus,
  ErpMatchStatus,
  FidelityCheck,
} from "@/lib/types";

type Tone = "default" | "accent" | "success" | "warning" | "danger";

type CatalogRow = {
  key: string;
  sourceUrl: string;
  sourceFolder: string;
  barcode: string;
  erpPrintDescription: string;
  manualDescription?: string;
  itemCode: string;
  productType: string;
  productDetail?: string;
  templateName: string;
  erpMatchStatus?: ErpMatchStatus;
  erpChanged?: boolean;
  analysisStatus: string;
  analysisTone: Tone;
  generationStatus: string;
  generationTone: Tone;
  generatedImageUrl?: string;
  generationId?: string;
  fidelity?: Pick<FidelityCheck, "checked" | "passed" | "score">;
  note?: string;
  editable?: boolean;
};

const ITEM_STATUS_TONE: Record<BulkItemStatus, Tone> = {
  queued: "default",
  processing: "accent",
  analyzed: "accent",
  completed: "success",
  failed: "danger",
  skipped: "default",
  needs_review: "warning",
};

const ITEM_STATUS_LABEL: Record<BulkItemStatus, string> = {
  queued: "Queued",
  processing: "Processing",
  analyzed: "Analyzed",
  completed: "Completed",
  failed: "Failed",
  skipped: "Skipped",
  needs_review: "Needs review",
};

const PRODUCT_STATUS_TONE: Record<CatalogProductStatus, Tone> = {
  pending: "default",
  analyzed: "accent",
  generated: "success",
  failed: "danger",
  needs_review: "warning",
};

const PRODUCT_STATUS_LABEL: Record<CatalogProductStatus, string> = {
  pending: "Pending",
  analyzed: "Analyzed",
  generated: "Generated",
  failed: "Failed",
  needs_review: "Needs review",
};

function distinct(values: string[]): string[] {
  return [...new Set(values.filter(Boolean))].sort((a, b) =>
    a.localeCompare(b, undefined, { numeric: true, sensitivity: "base" }),
  );
}

function analysisOfItem(item: BulkItem): { label: string; tone: Tone } {
  if (item.analysis) return { label: "Analyzed", tone: "success" };
  if (item.status === "processing") return { label: item.stage ? `${item.stage}…` : "In progress", tone: "accent" };
  if (item.status === "needs_review") return { label: "Not analyzed", tone: "warning" };
  if (item.status === "failed") return { label: "Not analyzed", tone: "danger" };
  return { label: "Pending", tone: "default" };
}

function fidelityLabel(fidelity?: Pick<FidelityCheck, "checked" | "passed" | "score">): string {
  if (!fidelity?.checked) return "—";
  const verdict = fidelity.passed ? "Passed" : "Issue";
  return typeof fidelity.score === "number" ? `${fidelity.score}/100 · ${verdict}` : verdict;
}

function jobItemRows(job: BulkJobRecord): CatalogRow[] {
  const mode = job.automation?.processingMode ?? "analyze_only";
  return job.items.map((item) => {
    const analysis = analysisOfItem(item);
    const generationLabel =
      item.status === "completed" && mode !== "analyze_generate"
        ? "Analyzed"
        : ITEM_STATUS_LABEL[item.status];
    return {
      key: item.id,
      sourceUrl: item.productImages[0] ?? "",
      sourceFolder: item.sourceFolder ?? "—",
      barcode: item.barcode ?? "",
      erpPrintDescription: item.erp?.printDescription ?? "",
      manualDescription: item.manualDescription,
      itemCode: item.erp?.itemCode ?? "",
      productType: item.productKind ? CATALOG_PRODUCT_KIND_LABELS[item.productKind] : "",
      productDetail: item.analysis?.category,
      templateName: item.selectedTemplateName ?? "",
      erpMatchStatus: item.erpMatchStatus,
      erpChanged: item.erpChanged,
      analysisStatus: analysis.label,
      analysisTone: analysis.tone,
      generationStatus: generationLabel,
      generationTone: ITEM_STATUS_TONE[item.status],
      generatedImageUrl: item.generatedImageUrl,
      generationId: item.generationId,
      fidelity: item.fidelityCheck,
      note: item.reviewReason ?? item.error,
      editable:
        item.status === "needs_review" ||
        (item.erpMatchStatus !== undefined && item.erpMatchStatus !== "matched"),
    };
  });
}

function folderProductRows(folder: CatalogFolderSummary): CatalogRow[] {
  return folder.products.map((product) => {
    const status = product.status ?? "pending";
    return {
      key: `${folder.folder}:${product.productKey}`,
      sourceUrl: product.images[0]?.url ?? "",
      sourceFolder: folder.folder,
      barcode: product.barcode,
      erpPrintDescription: product.erp?.printDescription ?? "",
      manualDescription: product.manualDescription,
      itemCode: product.erp?.itemCode ?? "",
      productType: product.productKind ? CATALOG_PRODUCT_KIND_LABELS[product.productKind] : "",
      productDetail: product.analysis?.category,
      templateName: product.selectedTemplateName ?? "",
      erpMatchStatus: product.erpMatchStatus,
      erpChanged: product.erpChanged,
      analysisStatus: product.analysis
        ? "Analyzed"
        : status === "needs_review"
          ? "Not analyzed"
          : "Pending",
      analysisTone: product.analysis
        ? "success"
        : status === "needs_review"
          ? "warning"
          : "default",
      generationStatus: PRODUCT_STATUS_LABEL[status],
      generationTone: PRODUCT_STATUS_TONE[status],
      generatedImageUrl: product.generatedImageUrl,
      fidelity: product.fidelityCheck,
      note: product.reviewReason ?? product.lastError ?? product.erpMessage,
    };
  });
}

function CatalogDataTable({
  rows,
  emptyText,
  onEdit,
  scrollClassName,
}: {
  rows: CatalogRow[];
  emptyText: string;
  onEdit?: (rowKey: string) => void;
  scrollClassName?: string;
}) {
  const [folderFilter, setFolderFilter] = useState("");
  const [barcodeFilter, setBarcodeFilter] = useState("");
  const [descriptionFilter, setDescriptionFilter] = useState("");
  const [itemCodeFilter, setItemCodeFilter] = useState("");
  const [typeFilter, setTypeFilter] = useState("");
  const [erpFilter, setErpFilter] = useState("");
  const [statusFilter, setStatusFilter] = useState("");

  const folderOptions = useMemo(
    () => distinct(rows.map((row) => row.sourceFolder).filter((value) => value !== "—")),
    [rows],
  );
  const typeOptions = useMemo(() => distinct(rows.map((row) => row.productType)), [rows]);
  const erpOptions = useMemo(
    () =>
      distinct(rows.map((row) => row.erpMatchStatus ?? "")).sort((a, b) =>
        ERP_MATCH_STATUS_LABELS[a as ErpMatchStatus].localeCompare(
          ERP_MATCH_STATUS_LABELS[b as ErpMatchStatus],
        ),
      ),
    [rows],
  );
  const statusOptions = useMemo(() => distinct(rows.map((row) => row.generationStatus)), [rows]);

  const filtered = useMemo(() => {
    const barcodeQuery = barcodeFilter.trim().toLowerCase();
    const descriptionQuery = descriptionFilter.trim().toLowerCase();
    const itemCodeQuery = itemCodeFilter.trim().toLowerCase();
    return rows.filter((row) => {
      if (folderFilter && row.sourceFolder !== folderFilter) return false;
      if (barcodeQuery && !row.barcode.toLowerCase().includes(barcodeQuery)) return false;
      if (descriptionQuery) {
        const text = `${row.erpPrintDescription} ${row.manualDescription ?? ""}`.toLowerCase();
        if (!text.includes(descriptionQuery)) return false;
      }
      if (itemCodeQuery && !row.itemCode.toLowerCase().includes(itemCodeQuery)) return false;
      if (typeFilter && row.productType !== typeFilter) return false;
      if (erpFilter && (row.erpMatchStatus ?? "") !== erpFilter) return false;
      if (statusFilter && row.generationStatus !== statusFilter) return false;
      return true;
    });
  }, [
    rows,
    folderFilter,
    barcodeFilter,
    descriptionFilter,
    itemCodeFilter,
    typeFilter,
    erpFilter,
    statusFilter,
  ]);

  const hasFilters = Boolean(
    folderFilter ||
      barcodeFilter.trim() ||
      descriptionFilter.trim() ||
      itemCodeFilter.trim() ||
      typeFilter ||
      erpFilter ||
      statusFilter,
  );

  return (
    <div>
      <div className="grid gap-2 sm:grid-cols-2 lg:grid-cols-4">
        <label className="block">
          <span className="mb-1 block text-[9px] font-semibold uppercase tracking-[0.14em] text-[var(--muted-2)]">
            R2 Folder
          </span>
          <Select
            value={folderFilter}
            onChange={(event) => setFolderFilter(event.target.value)}
            className="h-8 text-[11px]"
          >
            <option value="">All folders</option>
            {folderOptions.map((value) => (
              <option key={value} value={value}>
                {value}
              </option>
            ))}
          </Select>
        </label>
        <label className="block">
          <span className="mb-1 block text-[9px] font-semibold uppercase tracking-[0.14em] text-[var(--muted-2)]">
            Barcode Number
          </span>
          <Input
            value={barcodeFilter}
            onChange={(event) => setBarcodeFilter(event.target.value)}
            placeholder="e.g. 12A1833"
            className="h-8 text-[11px]"
          />
        </label>
        <label className="block">
          <span className="mb-1 block text-[9px] font-semibold uppercase tracking-[0.14em] text-[var(--muted-2)]">
            Print Description
          </span>
          <Input
            value={descriptionFilter}
            onChange={(event) => setDescriptionFilter(event.target.value)}
            placeholder="e.g. silk saree"
            className="h-8 text-[11px]"
          />
        </label>
        <label className="block">
          <span className="mb-1 block text-[9px] font-semibold uppercase tracking-[0.14em] text-[var(--muted-2)]">
            Item Code
          </span>
          <Input
            value={itemCodeFilter}
            onChange={(event) => setItemCodeFilter(event.target.value)}
            className="h-8 text-[11px]"
          />
        </label>
        <label className="block">
          <span className="mb-1 block text-[9px] font-semibold uppercase tracking-[0.14em] text-[var(--muted-2)]">
            Product Type
          </span>
          <Select
            value={typeFilter}
            onChange={(event) => setTypeFilter(event.target.value)}
            className="h-8 text-[11px]"
          >
            <option value="">All types</option>
            {typeOptions.map((value) => (
              <option key={value} value={value}>
                {value}
              </option>
            ))}
          </Select>
        </label>
        <label className="block">
          <span className="mb-1 block text-[9px] font-semibold uppercase tracking-[0.14em] text-[var(--muted-2)]">
            ERP Match Status
          </span>
          <Select
            value={erpFilter}
            onChange={(event) => setErpFilter(event.target.value)}
            className="h-8 text-[11px]"
          >
            <option value="">All ERP statuses</option>
            {erpOptions.map((value) => (
              <option key={value} value={value}>
                {ERP_MATCH_STATUS_LABELS[value as ErpMatchStatus] ?? value}
              </option>
            ))}
          </Select>
        </label>
        <label className="block">
          <span className="mb-1 block text-[9px] font-semibold uppercase tracking-[0.14em] text-[var(--muted-2)]">
            Generation Status
          </span>
          <Select
            value={statusFilter}
            onChange={(event) => setStatusFilter(event.target.value)}
            className="h-8 text-[11px]"
          >
            <option value="">All statuses</option>
            {statusOptions.map((value) => (
              <option key={value} value={value}>
                {value}
              </option>
            ))}
          </Select>
        </label>
        <div className="flex items-end justify-between gap-2">
          <p className="text-[10px] text-[var(--muted-2)]">
            Showing {filtered.length} of {rows.length} product{rows.length === 1 ? "" : "s"}
          </p>
          {hasFilters ? (
            <Button
              size="sm"
              variant="outline"
              className="h-8 px-2.5 text-[10px]"
              onClick={() => {
                setFolderFilter("");
                setBarcodeFilter("");
                setDescriptionFilter("");
                setItemCodeFilter("");
                setTypeFilter("");
                setErpFilter("");
                setStatusFilter("");
              }}
            >
              Clear
            </Button>
          ) : null}
        </div>
      </div>

      <div
        className={
          scrollClassName ??
          "mt-3 overflow-x-auto rounded-xl border border-[var(--border)]"
        }
      >
        {filtered.length === 0 ? (
          <p className="px-4 py-6 text-center text-[11px] text-[var(--muted-2)]">
            {rows.length === 0 ? emptyText : "No products match these filters."}
          </p>
        ) : (
          <table className="w-full min-w-[1280px] border-collapse text-left text-[11px]">
            <thead>
              <tr className="border-b border-[var(--border)] bg-[var(--surface-2)]/60 text-[9px] uppercase tracking-[0.12em] text-[var(--muted-2)]">
                <th className="px-2.5 py-2 font-semibold">Source Image</th>
                <th className="px-2.5 py-2 font-semibold">Source Folder</th>
                <th className="px-2.5 py-2 font-semibold">Barcode Number</th>
                <th className="px-2.5 py-2 font-semibold">ERP Print Description</th>
                <th className="px-2.5 py-2 font-semibold">Item Code</th>
                <th className="px-2.5 py-2 font-semibold">AI Detected Product Type</th>
                <th className="px-2.5 py-2 font-semibold">Selected Template</th>
                <th className="px-2.5 py-2 font-semibold">ERP Match Status</th>
                <th className="px-2.5 py-2 font-semibold">Analysis Status</th>
                <th className="px-2.5 py-2 font-semibold">Generation Status</th>
                <th className="px-2.5 py-2 font-semibold">Generated Image</th>
                <th className="px-2.5 py-2 font-semibold">Quality Score</th>
                <th className="px-2.5 py-2 font-semibold">Actions</th>
              </tr>
            </thead>
            <tbody>
              {filtered.map((row) => (
                <tr
                  key={row.key}
                  className="border-b border-[var(--border)] align-top last:border-b-0"
                >
                  <td className="px-2.5 py-2">
                    {row.sourceUrl ? (
                      <img
                        src={row.sourceUrl}
                        alt=""
                        className="h-12 w-10 rounded-lg object-cover"
                      />
                    ) : (
                      <span className="text-[var(--muted-2)]">—</span>
                    )}
                  </td>
                  <td className="px-2.5 py-2 text-[var(--muted)]">{row.sourceFolder}</td>
                  <td className="px-2.5 py-2 font-mono text-[10px] font-medium text-[var(--ink)]">
                    {row.barcode || "—"}
                  </td>
                  <td className="max-w-[220px] px-2.5 py-2">
                    <p className="break-words text-[var(--ink)]">
                      {row.erpPrintDescription || "—"}
                    </p>
                    {row.manualDescription ? (
                      <p className="mt-0.5 break-words text-[10px] text-[var(--accent-strong)]">
                        Manual: {row.manualDescription}
                      </p>
                    ) : null}
                  </td>
                  <td className="px-2.5 py-2 font-mono text-[10px] text-[var(--muted)]">
                    {row.itemCode || "—"}
                  </td>
                  <td className="px-2.5 py-2">
                    <p className="text-[var(--ink)]">{row.productType || "—"}</p>
                    {row.productDetail && row.productDetail !== row.productType ? (
                      <p className="mt-0.5 text-[10px] text-[var(--muted-2)]">
                        {row.productDetail}
                      </p>
                    ) : null}
                  </td>
                  <td className="px-2.5 py-2 text-[var(--muted)]">{row.templateName || "—"}</td>
                  <td className="px-2.5 py-2">
                    <div className="flex flex-wrap gap-1">
                      {row.erpMatchStatus ? (
                        <Badge variant={ERP_MATCH_BADGE_VARIANT[row.erpMatchStatus]}>
                          {ERP_MATCH_STATUS_LABELS[row.erpMatchStatus]}
                        </Badge>
                      ) : (
                        <span className="text-[var(--muted-2)]">—</span>
                      )}
                      {row.erpChanged ? <Badge variant="warning">ERP changed</Badge> : null}
                    </div>
                  </td>
                  <td className="px-2.5 py-2">
                    <Badge variant={row.analysisTone}>{row.analysisStatus}</Badge>
                  </td>
                  <td className="px-2.5 py-2">
                    <Badge variant={row.generationTone}>{row.generationStatus}</Badge>
                    {row.note ? (
                      <p className="mt-1 line-clamp-3 max-w-[200px] text-[10px] leading-snug text-[var(--muted-2)]">
                        {row.note}
                      </p>
                    ) : null}
                  </td>
                  <td className="px-2.5 py-2">
                    {row.generatedImageUrl ? (
                      <a href={row.generatedImageUrl} target="_blank" rel="noreferrer">
                        <img
                          src={row.generatedImageUrl}
                          alt=""
                          className="h-12 w-10 rounded-lg object-cover"
                        />
                      </a>
                    ) : (
                      <span className="text-[var(--muted-2)]">—</span>
                    )}
                  </td>
                  <td className="px-2.5 py-2 text-[10px] text-[var(--muted)]">
                    {fidelityLabel(row.fidelity)}
                  </td>
                  <td className="px-2.5 py-2">
                    <div className="flex flex-wrap items-center gap-1.5">
                      {row.generationId ? (
                        <Link
                          href={`/history?open=${row.generationId}`}
                          className="text-[10px] font-medium text-[var(--accent-strong)] underline underline-offset-2"
                        >
                          View
                        </Link>
                      ) : null}
                      {row.editable && onEdit ? (
                        <Button
                          size="sm"
                          variant="outline"
                          className="h-7 gap-1 px-2 text-[10px]"
                          onClick={() => onEdit(row.key)}
                        >
                          <Pencil className="h-3 w-3" />
                          Description
                        </Button>
                      ) : null}
                      {!row.generationId && !(row.editable && onEdit) ? (
                        <span className="text-[var(--muted-2)]">—</span>
                      ) : null}
                    </div>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </div>
    </div>
  );
}

/** Automation dashboard table for one job: all 13 ERP/catalog columns and 7 filters. */
export function AutomationItemsTable({
  job,
  onEditDescription,
}: {
  job: BulkJobRecord;
  onEditDescription: (job: BulkJobRecord, item: BulkItem) => void;
}) {
  const rows = useMemo(() => jobItemRows(job), [job]);
  return (
    <CatalogDataTable
      rows={rows}
      emptyText="No products in this job."
      onEdit={(rowKey) => {
        const item = job.items.find((entry) => entry.id === rowKey);
        if (item) onEditDescription(job, item);
      }}
    />
  );
}

/** R2 Image Library preview table for one folder. */
export function R2LibraryTable({
  folder,
  className,
}: {
  folder: CatalogFolderSummary;
  className?: string;
}) {
  const rows = useMemo(() => folderProductRows(folder), [folder]);
  return <CatalogDataTable rows={rows} emptyText="No products in this folder." scrollClassName={className} />;
}
