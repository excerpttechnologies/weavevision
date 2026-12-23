/* eslint-disable @next/next/no-img-element */
"use client";

import { useMemo, useState } from "react";
import Link from "next/link";
import {
  AlertCircle,
  Plus,
  Sparkles,
  Trash2,
  UserRound,
  Wand2,
} from "lucide-react";
import { PageHeader } from "@/components/page-header";
import { Badge } from "@/components/ui/badge";
import { Button, buttonVariants } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Dialog } from "@/components/ui/dialog";
import { Field, Input, Select, Textarea } from "@/components/ui/input";
import { Spinner } from "@/components/ui/spinner";
import { MODEL_LIBRARY } from "@/lib/models";
import type { CustomModelRecord, ModelProfile } from "@/lib/types";
import { cn } from "@/lib/utils";

const GROUPS = [
  "All",
  "Indian Female",
  "Indian Male",
  "International",
  "Mannequins",
  "Custom",
] as const;

const TONE_COLORS: Record<string, string> = {
  "Glossy black": "#1c1a19",
  "Matte black": "#262220",
  "Deep brown": "#5a3826",
  "Deep-brown": "#5a3826",
  "Rich deep brown": "#4b2c1d",
  "Warm brown": "#8a5a3b",
  "Warm medium brown": "#9c6849",
  "Golden brown": "#a9764f",
  "Medium brown": "#9a6c4f",
  "Medium": "#c08a65",
  "Wheatish": "#c69573",
  "Light olive": "#d1a483",
  "Fair": "#e5c3ab",
  "Fair cool tone": "#e8c8b8",
  "Light": "#ecc7ad",
  "Light warm": "#e3bc9e",
  "Caramel": "#b97e52",
  "Brown": "#9f6a45",
  "Olive": "#bd8a68",
  "Ivory white": "#f0e9dd",
  "Matte white": "#f2ece1",
  "Natural linen": "#d8c9b2",
  "Dusky warm": "#7a5038",
};

const GROUP_GRADIENTS: Record<string, string> = {
  "Indian Female": "from-rose-100 via-amber-50 to-[#f7efe6]",
  "Indian Male": "from-slate-100 via-stone-100 to-[#eef1f4]",
  International: "from-violet-100 via-rose-50 to-[#f6f0ec]",
  Mannequins: "from-stone-200 via-neutral-100 to-[#f2efe9]",
  Custom: "from-emerald-100 via-teal-50 to-[#f1f6f3]",
};

function initials(name: string) {
  return name
    .split(" ")
    .map((part) => part[0])
    .join("")
    .slice(0, 2)
    .toUpperCase();
}

type ModelCard = ModelProfile & { customId?: string };

export function ModelLibrary({ initialCustom }: { initialCustom: CustomModelRecord[] }) {
  const [custom, setCustom] = useState(initialCustom);
  const [group, setGroup] = useState<(typeof GROUPS)[number]>("All");
  const [selected, setSelected] = useState<ModelCard | null>(null);
  const [open, setOpen] = useState(false);
  const [name, setName] = useState("");
  const [modelGroup, setModelGroup] = useState("Indian Female");
  const [description, setDescription] = useState("");
  const [prompt, setPrompt] = useState("");
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");

  const customProfiles: ModelCard[] = useMemo(
    () =>
      custom.map((item) => ({
        id: item.id,
        name: item.name,
        group: item.group as ModelProfile["group"],
        description: item.description,
        skinTone: "Custom",
        hair: "As described",
        body: "As described",
        prompt: item.prompt,
        custom: true,
        customId: item.id,
      })),
    [custom],
  );

  const allModels: ModelCard[] = useMemo(
    () => [...MODEL_LIBRARY, ...customProfiles],
    [customProfiles],
  );

  const filtered = allModels.filter((model) => {
    if (group === "All") return true;
    if (group === "Custom") return Boolean(model.custom);
    return model.group === group;
  });

  async function createModel() {
    if (name.trim().length < 2) {
      setError("Give the model a name.");
      return;
    }
    if (prompt.trim().length < 15) {
      setError("Describe the model appearance in at least a few words.");
      return;
    }
    setSaving(true);
    setError("");
    try {
      const response = await fetch("/api/models", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          name: name.trim(),
          group: modelGroup,
          description: description.trim(),
          prompt: prompt.trim(),
        }),
      });
      const data = (await response.json()) as { model?: CustomModelRecord; error?: string };
      if (!response.ok || !data.model) {
        throw new Error(data.error ?? "The model could not be saved.");
      }
      setCustom((previous) => [data.model as CustomModelRecord, ...previous]);
      setOpen(false);
      setName("");
      setDescription("");
      setPrompt("");
      setNotice("Custom model saved. It is now available in the studio.");
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "The model could not be saved.");
    } finally {
      setSaving(false);
    }
  }

  async function deleteModel(model: ModelCard) {
    if (!model.custom) return;
    if (!window.confirm(`Delete the custom model "${model.name}"?`)) return;
    try {
      const response = await fetch(`/api/models/${model.id}`, { method: "DELETE" });
      const data = (await response.json()) as { error?: string };
      if (!response.ok) throw new Error(data.error ?? "The model could not be deleted.");
      setCustom((previous) => previous.filter((item) => item.id !== model.id));
      setNotice("Custom model deleted.");
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "The model could not be deleted.");
    }
  }

  return (
    <div>
      <PageHeader
        eyebrow="Model library"
        title="Reusable faces and forms."
        description="Each built-in profile has a reusable reference image and a short appearance prompt for a synthetic model or mannequin. Use the same profile across a photoshoot to keep the look consistent."
        actions={
          <>
            <Badge variant="outline">{MODEL_LIBRARY.length} built in · {custom.length} custom</Badge>
            <Button size="sm" onClick={() => setOpen(true)} className="gap-1.5">
              <Plus className="h-3.5 w-3.5" />
              New model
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

      <div className="mb-5 flex flex-wrap gap-1 rounded-full bg-[var(--surface-2)] p-1">
        {GROUPS.map((item) => (
          <button
            key={item}
            type="button"
            onClick={() => setGroup(item)}
            className={cn(
              "rounded-full px-3 py-1.5 text-[11px] transition",
              group === item
                ? "bg-[var(--surface)] font-medium text-[var(--ink)] shadow-sm"
                : "text-[var(--muted)] hover:text-[var(--ink)]",
            )}
          >
            {item}
            {item === "Custom" ? ` (${custom.length})` : ""}
          </button>
        ))}
      </div>

      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3 2xl:grid-cols-4">
        {filtered.map((model) => (
          <Card key={model.id} className="flex flex-col overflow-hidden">
            <div
              className={cn(
                "relative flex h-48 items-center justify-center overflow-hidden bg-gradient-to-br",
                GROUP_GRADIENTS[model.group] ?? "from-stone-100 to-white",
              )}
            >
              {model.referenceImage ? (
                <>
                  <img
                    src={model.referenceImage}
                    alt={`${model.name} reference image`}
                    loading="lazy"
                    className="h-full w-full object-cover object-top"
                  />
                  <span className="absolute left-2 top-2 rounded-full bg-black/55 px-2 py-0.5 text-[8px] uppercase tracking-[0.14em] text-white backdrop-blur">
                    Reference image
                  </span>
                </>
              ) : (
                <>
                  <div className="absolute inset-0 grain opacity-60" />
                  <div className="relative flex flex-col items-center">
                    <span
                      className="flex h-16 w-16 items-center justify-center rounded-full text-lg font-semibold text-white shadow-lg ring-4 ring-white/40"
                      style={{ backgroundColor: TONE_COLORS[model.skinTone] ?? "#b08a6a" }}
                    >
                      {model.group === "Mannequins" ? (
                        <UserRound className="h-7 w-7" />
                      ) : (
                        initials(model.name)
                      )}
                    </span>
                    <span className="mt-2 rounded-full bg-white/70 px-2 py-0.5 text-[8px] uppercase tracking-[0.14em] text-[#5c4b3b] backdrop-blur">
                      {model.group}
                    </span>
                  </div>
                </>
              )}
              {model.custom ? (
                <Badge variant="accent" className="absolute right-2 top-2">
                  Custom
                </Badge>
              ) : null}
            </div>
            <div className="flex flex-1 flex-col p-4">
              <div className="flex items-start justify-between gap-2">
                <div className="min-w-0">
                  <h3 className="truncate text-sm font-semibold text-[var(--ink)]">{model.name}</h3>
                  <p className="mt-0.5 line-clamp-2 text-[10px] leading-relaxed text-[var(--muted)]">
                    {model.description}
                  </p>
                </div>
              </div>
              <div className="mt-2 flex flex-wrap gap-1">
                {[model.skinTone, model.hair, model.body]
                  .filter(Boolean)
                  .slice(0, 3)
                  .map((trait) => (
                    <span
                      key={trait}
                      className="rounded-full bg-[var(--surface-2)] px-1.5 py-0.5 text-[8px] text-[var(--muted-2)]"
                    >
                      {trait}
                    </span>
                  ))}
              </div>
              <div className="mt-auto flex items-center gap-1 pt-3">
                <Button
                  size="sm"
                  variant="outline"
                  className="h-7 flex-1 text-[10px]"
                  onClick={() => setSelected(model)}
                >
                  View prompt
                </Button>
                <Link
                  href={`/generate?subject=${model.id}`}
                  className={cn(buttonVariants({ size: "sm" }), "h-7 gap-1 px-2 text-[10px]")}
                >
                  <Wand2 className="h-3 w-3" />
                  Use
                </Link>
                {model.custom ? (
                  <Button
                    size="sm"
                    variant="ghost"
                    className="h-7 px-1.5 text-[10px] text-[var(--danger)]"
                    onClick={() => deleteModel(model)}
                    aria-label="Delete custom model"
                  >
                    <Trash2 className="h-3 w-3" />
                  </Button>
                ) : null}
              </div>
            </div>
          </Card>
        ))}
      </div>

      {custom.length === 0 && group === "Custom" ? (
        <Card className="flex flex-col items-center justify-center px-6 py-16 text-center">
          <Sparkles className="h-6 w-6 text-[var(--muted-2)]" />
          <p className="font-display mt-3 text-xl text-[var(--ink)]">No custom models yet.</p>
          <p className="mt-1 max-w-xs text-xs text-[var(--muted)]">
            Create a reusable appearance description and use it across a photoshoot.
          </p>
          <Button size="sm" onClick={() => setOpen(true)} className="mt-4 gap-1.5">
            <Plus className="h-3.5 w-3.5" />
            New model
          </Button>
        </Card>
      ) : null}

      <div className="mt-6 rounded-2xl border border-[var(--border)] bg-[var(--surface)] p-4">
        <p className="text-[10px] leading-relaxed text-[var(--muted)]">
          These are synthetic profiles and generated reference images, not real people. When you pick
          a built-in profile, its reference image is sent as a model reference: the face, hair and
          build come from that image, and the clothing in it is always replaced by your product. The
          garment in the reference image is never copied. A reference helps with consistency; it
          cannot guarantee an identical face on every run.
        </p>
      </div>

      <Dialog
        open={Boolean(selected)}
        onClose={() => setSelected(null)}
        title={selected?.name ?? "Model"}
        description={selected ? `${selected.group} · synthetic profile` : undefined}
        size="md"
        footer={
          selected ? (
            <>
              <Button variant="outline" size="sm" onClick={() => setSelected(null)}>
                Close
              </Button>
              <Link
                href={`/generate?subject=${selected.id}`}
                className={cn(buttonVariants({ size: "sm" }), "gap-1.5")}
              >
                <Wand2 className="h-3.5 w-3.5" />
                Use in studio
              </Link>
            </>
          ) : null
        }
      >
        {selected ? (
          <div className="space-y-4">
            {selected.referenceImage ? (
              <div className="flex justify-center">
                <img
                  src={selected.referenceImage}
                  alt={`${selected.name} reference image`}
                  className="max-h-72 rounded-2xl border border-[var(--border)] object-cover object-top"
                />
              </div>
            ) : null}
            <div className="grid grid-cols-3 gap-2 text-center">
              {[
                ["Skin tone", selected.skinTone || "—"],
                ["Hair", selected.hair || "—"],
                ["Build", selected.body || "—"],
              ].map(([label, value]) => (
                <div key={label} className="rounded-xl bg-[var(--surface-2)] px-2 py-3">
                  <p className="text-[8px] uppercase tracking-[0.14em] text-[var(--muted-2)]">{label}</p>
                  <p className="mt-1 text-[10px] text-[var(--ink)]">{value}</p>
                </div>
              ))}
            </div>
            <div>
              <p className="mb-1 text-[10px] font-semibold uppercase tracking-[0.14em] text-[var(--muted)]">
                Prompt fragment
              </p>
              <p className="rounded-xl border border-[var(--border)] bg-[var(--surface-2)] p-3 text-xs leading-relaxed text-[var(--muted)]">
                {selected.prompt}
              </p>
            </div>
          </div>
        ) : null}
      </Dialog>

      <Dialog
        open={open}
        onClose={() => setOpen(false)}
        title="New custom model"
        description="Describe the appearance in clear physical terms. The description is added to prompts."
        size="md"
        footer={
          <>
            <Button variant="ghost" size="sm" onClick={() => setOpen(false)}>
              Cancel
            </Button>
            <Button size="sm" onClick={createModel} disabled={saving}>
              {saving ? <Spinner /> : null}
              Save model
            </Button>
          </>
        }
      >
        <div className="space-y-3">
          <div className="grid gap-3 sm:grid-cols-2">
            <Field label="Name">
              <Input value={name} onChange={(event) => setName(event.target.value)} placeholder="Elena review model" />
            </Field>
            <Field label="Group">
              <Select value={modelGroup} onChange={(event) => setModelGroup(event.target.value)}>
                {GROUPS.filter((item) => !["All", "Custom"].includes(item)).map((item) => (
                  <option key={item} value={item}>
                    {item}
                  </option>
                ))}
              </Select>
            </Field>
          </div>
          <Field label="Short description">
            <Input
              value={description}
              onChange={(event) => setDescription(event.target.value)}
              placeholder="Warm skin, long braid, calm editorial posture"
            />
          </Field>
          <Field
            label="Appearance prompt"
            hint="Example: an adult Indian female model with warm brown skin, long dark braid, natural makeup and a simple blouse."
          >
            <Textarea
              value={prompt}
              onChange={(event) => setPrompt(event.target.value)}
              className="min-h-[120px] text-xs"
            />
          </Field>
          <p className="text-[10px] leading-relaxed text-[var(--muted-2)]">
            Do not describe a real, identifiable person. Use a generic synthetic description.
          </p>
          {error ? <p className="text-[10px] text-[var(--danger)]">{error}</p> : null}
        </div>
      </Dialog>
    </div>
  );
}
