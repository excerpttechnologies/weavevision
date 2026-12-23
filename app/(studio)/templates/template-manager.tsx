"use client";

import { useMemo, useState } from "react";
import Link from "next/link";
import {
  AlertCircle,
  BookOpen,
  Copy,
  FileText,
  Pencil,
  Plus,
  RotateCcw,
  Search,
  Star,
  Trash2,
} from "lucide-react";
import { PageHeader } from "@/components/page-header";
import { Badge } from "@/components/ui/badge";
import { Button, buttonVariants } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Dialog } from "@/components/ui/dialog";
import { Field, Input, Select, Textarea } from "@/components/ui/input";
import { Spinner, Switch } from "@/components/ui/spinner";
import type { TemplateRecord } from "@/lib/types";
import { cn, formatDateTime } from "@/lib/utils";

const CATEGORIES = [
  { id: "saree", name: "Saree" },
  { id: "garment", name: "Garment" },
  { id: "fabric", name: "Fabric" },
  { id: "detail", name: "Detail" },
  { id: "product", name: "Product" },
];

type EditorState = {
  mode: "create" | "edit";
  id?: string;
  name: string;
  description: string;
  category: string;
  instructions: string;
  enabled: boolean;
  isDefault: boolean;
};

const emptyEditor: EditorState = {
  mode: "create",
  name: "",
  description: "",
  category: "saree",
  instructions: "",
  enabled: true,
  isDefault: false,
};

export function TemplateManager({ initialTemplates }: { initialTemplates: TemplateRecord[] }) {
  const [templates, setTemplates] = useState(initialTemplates);
  const [query, setQuery] = useState("");
  const [filter, setFilter] = useState<"all" | "system" | "custom">("all");
  const [editor, setEditor] = useState<EditorState | null>(null);
  const [preview, setPreview] = useState<TemplateRecord | null>(null);
  const [busy, setBusy] = useState("");
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");

  const filtered = useMemo(() => {
    const term = query.toLowerCase().trim();
    return templates.filter((template) => {
      if (filter === "system" && !template.isSystem) return false;
      if (filter === "custom" && template.isSystem) return false;
      if (!term) return true;
      return `${template.name} ${template.description} ${template.category}`
        .toLowerCase()
        .includes(term);
    });
  }, [templates, query, filter]);

  const defaultTemplate = templates.find((template) => template.isDefault);

  async function refresh() {
    const response = await fetch("/api/templates");
    const data = (await response.json()) as { templates?: TemplateRecord[] };
    if (response.ok && data.templates) setTemplates(data.templates);
  }

  async function patchTemplate(id: string, patch: Record<string, unknown>, message: string) {
    setBusy(id);
    setError("");
    try {
      const response = await fetch(`/api/templates/${id}`, {
        method: "PATCH",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(patch),
      });
      const data = (await response.json()) as { error?: string };
      if (!response.ok) throw new Error(data.error ?? "The template could not be updated.");
      await refresh();
      setNotice(message);
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "The template could not be updated.");
    } finally {
      setBusy("");
    }
  }

  async function saveEditor() {
    if (!editor) return;
    if (editor.name.trim().length < 2) {
      setError("Give the template a name.");
      return;
    }
    if (editor.instructions.trim().length < 20) {
      setError("The instructions are too short. Add the full direction.");
      return;
    }
    setBusy("editor");
    setError("");
    try {
      const response = await fetch(
        editor.mode === "create" ? "/api/templates" : `/api/templates/${editor.id}`,
        {
          method: editor.mode === "create" ? "POST" : "PATCH",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({
            name: editor.name.trim(),
            description: editor.description.trim(),
            category: editor.category,
            instructions: editor.instructions.trim(),
            enabled: editor.enabled,
            isDefault: editor.isDefault,
          }),
        },
      );
      const data = (await response.json()) as { error?: string };
      if (!response.ok) throw new Error(data.error ?? "The template could not be saved.");
      await refresh();
      setEditor(null);
      setNotice(editor.mode === "create" ? "Template created." : "Template updated.");
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "The template could not be saved.");
    } finally {
      setBusy("");
    }
  }

  async function duplicate(template: TemplateRecord) {
    setBusy(template.id);
    setError("");
    try {
      const response = await fetch("/api/templates", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          name: `${template.name} copy`,
          description: template.description,
          category: template.category,
          instructions: template.instructions,
          enabled: true,
          isDefault: false,
        }),
      });
      const data = (await response.json()) as { error?: string };
      if (!response.ok) throw new Error(data.error ?? "The template could not be duplicated.");
      await refresh();
      setNotice("Template duplicated.");
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "The template could not be duplicated.");
    } finally {
      setBusy("");
    }
  }

  async function remove(template: TemplateRecord) {
    if (!window.confirm(`Delete the template "${template.name}"?`)) return;
    setBusy(template.id);
    setError("");
    try {
      const response = await fetch(`/api/templates/${template.id}`, { method: "DELETE" });
      const data = (await response.json()) as { error?: string };
      if (!response.ok) throw new Error(data.error ?? "The template could not be deleted.");
      await refresh();
      setNotice("Template deleted.");
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "The template could not be deleted.");
    } finally {
      setBusy("");
    }
  }

  async function restoreDefaults() {
    if (!window.confirm("Restore the wording of all ten default templates? Custom templates stay.")) {
      return;
    }
    setBusy("restore");
    setError("");
    try {
      const response = await fetch("/api/templates/restore", { method: "POST" });
      const data = (await response.json()) as { templates?: TemplateRecord[]; error?: string };
      if (!response.ok) throw new Error(data.error ?? "Defaults could not be restored.");
      if (data.templates) setTemplates(data.templates);
      setNotice("Default templates restored.");
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "Defaults could not be restored.");
    } finally {
      setBusy("");
    }
  }

  return (
    <div>
      <PageHeader
        eyebrow="Prompt library"
        title="Prompt templates."
        description={`${templates.length} templates · default: ${defaultTemplate?.name ?? "none"}`}
        actions={
          <>
            <Button
              variant="outline"
              size="sm"
              onClick={restoreDefaults}
              disabled={busy === "restore"}
              className="gap-1.5"
            >
              {busy === "restore" ? <Spinner /> : <RotateCcw className="h-3.5 w-3.5" />}
              Restore defaults
            </Button>
            <Button size="sm" onClick={() => setEditor(emptyEditor)} className="gap-1.5">
              <Plus className="h-3.5 w-3.5" />
              New template
            </Button>
          </>
        }
      />

      {error ? (
        <div className="mb-4 flex items-start gap-2 rounded-xl bg-[var(--danger)]/10 px-4 py-3 text-xs text-[var(--danger)]">
          <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" />
          {error}
        </div>
      ) : null}
      {notice ? (
        <div className="mb-4 rounded-xl bg-emerald-500/10 px-4 py-3 text-xs text-emerald-700 dark:text-emerald-300">
          {notice}
        </div>
      ) : null}

      <div className="mb-5 flex flex-wrap items-center gap-2">
        <div className="relative min-w-[220px] flex-1 sm:max-w-xs">
          <Search className="absolute left-3 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-[var(--muted-2)]" />
          <Input
            value={query}
            onChange={(event) => setQuery(event.target.value)}
            placeholder="Search templates"
            className="h-9 pl-9 text-xs"
          />
        </div>
        <div className="flex gap-1 rounded-full bg-[var(--surface-2)] p-1">
          {(["all", "system", "custom"] as const).map((item) => (
            <button
              key={item}
              type="button"
              onClick={() => setFilter(item)}
              className={cn(
                "rounded-full px-3 py-1.5 text-[11px] capitalize transition",
                filter === item
                  ? "bg-[var(--surface)] font-medium text-[var(--ink)] shadow-sm"
                  : "text-[var(--muted)]",
              )}
            >
              {item}
            </button>
          ))}
        </div>
      </div>

      <div className="grid gap-3 lg:grid-cols-2">
        {filtered.map((template) => (
          <Card key={template.id} className="flex flex-col p-5">
            <div className="flex items-start justify-between gap-3">
              <div className="min-w-0">
                <div className="mb-1.5 flex flex-wrap items-center gap-1.5">
                  {template.isDefault ? (
                    <Badge variant="accent" className="gap-1">
                      <Star className="h-2.5 w-2.5" />
                      Default
                    </Badge>
                  ) : null}
                  <Badge variant={template.isSystem ? "default" : "outline"}>
                    {template.isSystem ? "Built in" : "Custom"}
                  </Badge>
                  {!template.enabled ? <Badge variant="warning">Disabled</Badge> : null}
                  <Badge variant="outline">{template.category}</Badge>
                </div>
                <h3 className="truncate text-sm font-semibold text-[var(--ink)]">{template.name}</h3>
                <p className="mt-1 line-clamp-2 text-[11px] leading-relaxed text-[var(--muted)]">
                  {template.description || "No description."}
                </p>
              </div>
              <Switch
                checked={template.enabled}
                disabled={template.isDefault || busy === template.id}
                onChange={(value) =>
                  patchTemplate(
                    template.id,
                    { enabled: value },
                    value ? "Template enabled." : "Template disabled.",
                  )
                }
                label="Enable template"
              />
            </div>

            <p className="mt-3 line-clamp-3 flex-1 rounded-xl bg-[var(--surface-2)] px-3 py-2 text-[10px] leading-relaxed text-[var(--muted-2)]">
              {template.instructions}
            </p>

            <div className="mt-3 flex flex-wrap items-center gap-1.5">
              <Button
                size="sm"
                variant="outline"
                className="h-7 gap-1 text-[10px]"
                onClick={() =>
                  setEditor({
                    mode: "edit",
                    id: template.id,
                    name: template.name,
                    description: template.description,
                    category: template.category,
                    instructions: template.instructions,
                    enabled: template.enabled,
                    isDefault: template.isDefault,
                  })
                }
              >
                <Pencil className="h-3 w-3" />
                Edit
              </Button>
              <Button
                size="sm"
                variant="ghost"
                className="h-7 gap-1 text-[10px]"
                onClick={() => setPreview(template)}
              >
                <FileText className="h-3 w-3" />
                Preview
              </Button>
              <Button
                size="sm"
                variant="ghost"
                className="h-7 gap-1 text-[10px]"
                onClick={() => duplicate(template)}
                disabled={busy === template.id}
              >
                <Copy className="h-3 w-3" />
                Duplicate
              </Button>
              {!template.isDefault ? (
                <Button
                  size="sm"
                  variant="ghost"
                  className="h-7 gap-1 text-[10px]"
                  onClick={() =>
                    patchTemplate(template.id, { isDefault: true }, "Default template updated.")
                  }
                  disabled={busy === template.id || !template.enabled}
                >
                  <Star className="h-3 w-3" />
                  Set default
                </Button>
              ) : null}
              {!template.isSystem ? (
                <Button
                  size="sm"
                  variant="ghost"
                  className="ml-auto h-7 gap-1 text-[10px] text-[var(--danger)]"
                  onClick={() => remove(template)}
                  disabled={busy === template.id}
                >
                  <Trash2 className="h-3 w-3" />
                  Delete
                </Button>
              ) : null}
            </div>
            <p className="mt-2 text-[9px] uppercase tracking-[0.14em] text-[var(--muted-2)]">
              Updated {formatDateTime(template.updatedAt)}
            </p>
          </Card>
        ))}
      </div>

      {filtered.length === 0 ? (
        <Card className="flex flex-col items-center justify-center px-6 py-16 text-center">
          <BookOpen className="h-6 w-6 text-[var(--muted-2)]" />
          <p className="mt-3 text-sm text-[var(--ink)]">No templates match this filter.</p>
        </Card>
      ) : null}

      <div className="mt-6 flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-[var(--border)] bg-[var(--surface)] p-4">
        <p className="text-[11px] text-[var(--muted)]">
          Templates are applied in the studio. The product fidelity instructions are always added.
        </p>
        <Link href="/generate" className={cn(buttonVariants({ size: "sm" }), "gap-1.5")}>
          <BookOpen className="h-3.5 w-3.5" />
          Open studio
        </Link>
      </div>

      <Dialog
        open={Boolean(editor)}
        onClose={() => setEditor(null)}
        title={editor?.mode === "create" ? "New template" : "Edit template"}
        description={
          editor?.mode === "edit"
            ? "Changes apply to new generations. Stored history keeps its original prompt."
            : "Write the direction once, then reuse it in the studio."
        }
        size="lg"
        footer={
          <>
            <Button variant="ghost" size="sm" onClick={() => setEditor(null)}>
              Cancel
            </Button>
            <Button size="sm" onClick={saveEditor} disabled={busy === "editor"}>
              {busy === "editor" ? <Spinner /> : null}
              {editor?.mode === "create" ? "Create template" : "Save changes"}
            </Button>
          </>
        }
      >
        {editor ? (
          <div className="space-y-3">
            <div className="grid gap-3 sm:grid-cols-2">
              <Field label="Template name">
                <Input
                  value={editor.name}
                  onChange={(event) => setEditor({ ...editor, name: event.target.value })}
                  placeholder="Saree to black mannequin"
                />
              </Field>
              <Field label="Category">
                <Select
                  value={editor.category}
                  onChange={(event) => setEditor({ ...editor, category: event.target.value })}
                >
                  {CATEGORIES.map((item) => (
                    <option key={item.id} value={item.id}>
                      {item.name}
                    </option>
                  ))}
                </Select>
              </Field>
            </div>
            <Field label="Short description">
              <Input
                value={editor.description}
                onChange={(event) => setEditor({ ...editor, description: event.target.value })}
                placeholder="What this template produces"
              />
            </Field>
            <Field label="Instructions" hint="Be specific about drape, background, lighting and preservation.">
              <Textarea
                value={editor.instructions}
                onChange={(event) => setEditor({ ...editor, instructions: event.target.value })}
                className="min-h-[240px] font-mono text-[11px] leading-relaxed"
                spellCheck={false}
              />
            </Field>
            <div className="flex flex-wrap items-center gap-5 rounded-xl bg-[var(--surface-2)] px-3 py-2.5">
              <label className="flex items-center gap-2 text-[11px] text-[var(--muted)]">
                <Switch
                  checked={editor.enabled}
                  onChange={(value) => setEditor({ ...editor, enabled: value })}
                />
                Enabled
              </label>
              <label className="flex items-center gap-2 text-[11px] text-[var(--muted)]">
                <Switch
                  checked={editor.isDefault}
                  onChange={(value) => setEditor({ ...editor, isDefault: value })}
                />
                Set as default
              </label>
            </div>
            <p className="text-[10px] leading-relaxed text-[var(--muted-2)]">
              The product fidelity paragraph is appended to every prompt at generation time.
            </p>
          </div>
        ) : null}
      </Dialog>

      <Dialog
        open={Boolean(preview)}
        onClose={() => setPreview(null)}
        title={preview?.name ?? "Template"}
        description={preview ? `${preview.category} · ${preview.isSystem ? "Built in" : "Custom"}` : undefined}
        size="lg"
        footer={
          <>
            <Button
              size="sm"
              variant="outline"
              onClick={() => {
                if (preview) {
                  void navigator.clipboard.writeText(preview.instructions);
                  setNotice("Template instructions copied.");
                }
              }}
            >
              Copy instructions
            </Button>
            <Button size="sm" onClick={() => setPreview(null)}>
              Close
            </Button>
          </>
        }
      >
        <p className="whitespace-pre-wrap text-xs leading-relaxed text-[var(--muted)]">
          {preview?.instructions}
        </p>
      </Dialog>
    </div>
  );
}
