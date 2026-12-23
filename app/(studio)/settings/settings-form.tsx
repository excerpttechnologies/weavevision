"use client";

import { useState } from "react";
import {
  AlertCircle,
  CheckCircle2,
  Database,
  HardDrive,
  IndianRupee,
  KeyRound,
  Lock,
  Save,
  Server,
  ShieldCheck,
} from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Field, Input, Select } from "@/components/ui/input";
import { Spinner, Switch } from "@/components/ui/spinner";
import type { AppSettings, TemplateRecord } from "@/lib/types";

type ServerInfo = {
  openaiConfigured: boolean;
  imageModel: string;
  visionModel: string;
  pricing: {
    label: string;
    textInputPerMillion: number;
    imageInputPerMillion: number;
    imageOutputPerMillion: number;
  };
  storage: string;
  database: string;
  authConfigured: boolean;
  r2Configured: boolean;
};

function StatusRow({
  label,
  value,
  ok,
  icon: Icon,
}: {
  label: string;
  value: string;
  ok: boolean;
  icon: React.ComponentType<{ className?: string }>;
}) {
  return (
    <div className="flex items-center justify-between gap-3 border-b border-[var(--border)] py-2.5 last:border-b-0">
      <div className="flex min-w-0 items-center gap-2">
        <Icon className="h-3.5 w-3.5 shrink-0 text-[var(--muted-2)]" />
        <span className="text-[11px] text-[var(--muted)]">{label}</span>
      </div>
      <span className="flex min-w-0 items-center gap-1.5 text-right">
        <span className="truncate font-mono text-[10px] text-[var(--ink)]" title={value}>
          {value}
        </span>
        {ok ? (
          <CheckCircle2 className="h-3.5 w-3.5 shrink-0 text-emerald-600" />
        ) : (
          <AlertCircle className="h-3.5 w-3.5 shrink-0 text-amber-500" />
        )}
      </span>
    </div>
  );
}

export function SettingsForm({
  settings,
  templates,
  server,
}: {
  settings: AppSettings;
  templates: TemplateRecord[];
  server: ServerInfo;
}) {
  const [daily, setDaily] = useState(String(settings.dailyLimitUsd));
  const [monthly, setMonthly] = useState(String(settings.monthlyLimitUsd));
  const [usdToInr, setUsdToInr] = useState(String(settings.usdToInr));
  const [defaultTemplateId, setDefaultTemplateId] = useState(settings.defaultTemplateId);
  const [requireReview, setRequireReview] = useState(settings.requireManualReview);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");

  async function save() {
    const dailyValue = Number(daily);
    const monthlyValue = Number(monthly);
    const rate = Number(usdToInr);
    if (!Number.isFinite(dailyValue) || dailyValue < 0) {
      setError("The daily limit must be a number of 0 or more.");
      return;
    }
    if (!Number.isFinite(monthlyValue) || monthlyValue < 0) {
      setError("The monthly limit must be a number of 0 or more.");
      return;
    }
    if (dailyValue > monthlyValue) {
      setError("The daily limit cannot be higher than the monthly limit.");
      return;
    }
    if (!Number.isFinite(rate) || rate <= 0) {
      setError("The INR rate must be greater than 0.");
      return;
    }
    setSaving(true);
    setError("");
    setNotice("");
    try {
      const response = await fetch("/api/settings", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          dailyLimitUsd: dailyValue,
          monthlyLimitUsd: monthlyValue,
          usdToInr: rate,
          defaultTemplateId,
          requireManualReview: requireReview,
        }),
      });
      const data = (await response.json()) as { error?: string };
      if (!response.ok) throw new Error(data.error ?? "Settings could not be saved.");
      setNotice("Settings saved.");
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "Settings could not be saved.");
    } finally {
      setSaving(false);
    }
  }

  return (
    <div className="grid gap-4 xl:grid-cols-[1.2fr_1fr]">
      <div className="space-y-4">
        <Card className="p-5">
          <div className="mb-4 flex items-center justify-between">
            <div>
              <p className="text-[10px] font-semibold uppercase tracking-[0.16em] text-[var(--muted-2)]">
                Spending
              </p>
              <h2 className="font-display mt-1 text-2xl text-[var(--ink)]">Cost guards</h2>
            </div>
            <ShieldCheck className="h-5 w-5 text-[var(--accent)]" />
          </div>
          <div className="grid gap-3 sm:grid-cols-2">
            <Field label="Daily limit (USD)" hint="A new generation is blocked when its estimate crosses this value.">
              <Input
                type="number"
                min="0"
                step="0.5"
                value={daily}
                onChange={(event) => setDaily(event.target.value)}
              />
            </Field>
            <Field label="Monthly limit (USD)" hint="Set 0 to switch the limit off.">
              <Input
                type="number"
                min="0"
                step="1"
                value={monthly}
                onChange={(event) => setMonthly(event.target.value)}
              />
            </Field>
          </div>
          <div className="mt-3 grid gap-3 sm:grid-cols-2">
            <Field label="USD to INR rate" hint="Used only for display and estimates.">
              <div className="relative">
                <IndianRupee className="absolute left-3 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-[var(--muted-2)]" />
                <Input
                  type="number"
                  min="1"
                  step="0.5"
                  className="pl-8"
                  value={usdToInr}
                  onChange={(event) => setUsdToInr(event.target.value)}
                />
              </div>
            </Field>
            <Field label="Default template">
              <Select
                value={defaultTemplateId}
                onChange={(event) => setDefaultTemplateId(event.target.value)}
              >
                {templates.map((template) => (
                  <option key={template.id} value={template.id}>
                    {template.name}
                  </option>
                ))}
              </Select>
            </Field>
          </div>
          <div className="mt-4 flex items-center justify-between rounded-xl bg-[var(--surface-2)] px-3 py-3">
            <div>
              <p className="text-xs font-medium text-[var(--ink)]">Require manual review</p>
              <p className="mt-0.5 text-[10px] text-[var(--muted-2)]">
                Show the review reminder on every generated image.
              </p>
            </div>
            <Switch checked={requireReview} onChange={setRequireReview} label="Require manual review" />
          </div>

          {error ? (
            <p className="mt-3 flex items-start gap-1.5 rounded-xl bg-[var(--danger)]/10 px-3 py-2 text-[11px] text-[var(--danger)]">
              <AlertCircle className="mt-0.5 h-3.5 w-3.5 shrink-0" />
              {error}
            </p>
          ) : null}
          {notice ? (
            <p className="mt-3 flex items-center gap-1.5 rounded-xl bg-emerald-500/10 px-3 py-2 text-[11px] text-emerald-700 dark:text-emerald-300">
              <CheckCircle2 className="h-3.5 w-3.5" />
              {notice}
            </p>
          ) : null}

          <div className="mt-4 flex justify-end">
            <Button onClick={save} disabled={saving} className="gap-1.5">
              {saving ? <Spinner /> : <Save className="h-4 w-4" />}
              Save settings
            </Button>
          </div>
        </Card>

        <Card className="p-5">
          <div className="mb-3 flex items-center justify-between">
            <h2 className="font-display text-2xl text-[var(--ink)]">Server configuration</h2>
            <Badge variant="outline">No secrets shown</Badge>
          </div>
          <StatusRow
            label="OpenAI API key"
            value={server.openaiConfigured ? "Configured" : "Missing"}
            ok={server.openaiConfigured}
            icon={KeyRound}
          />
          <StatusRow label="Image model" value={server.imageModel} ok icon={Server} />
          <StatusRow label="Vision model" value={server.visionModel} ok icon={Server} />
          <StatusRow
            label="Database"
            value={server.database === "mongodb" ? "MongoDB" : "Local JSON fallback"}
            ok={server.database === "mongodb"}
            icon={Database}
          />
          <StatusRow
            label="Image storage"
            value={server.r2Configured ? "Cloudflare R2" : "Local disk"}
            ok={server.r2Configured}
            icon={HardDrive}
          />
          <StatusRow
            label="Password gate"
            value={server.authConfigured ? "Enabled" : "Open local mode"}
            ok={server.authConfigured}
            icon={Lock}
          />
          <p className="mt-3 text-[10px] leading-relaxed text-[var(--muted-2)]">
            Set the environment variables in <code className="font-mono">.env.local</code> and
            restart. The OpenAI key is read only on the server and is never sent to the browser.
            Without a MongoDB URI, the app stores data in a local JSON file. Without R2, images stay
            in the local data folder.
          </p>
        </Card>
      </div>

      <div className="space-y-4">
        <Card className="p-5">
          <p className="text-[10px] font-semibold uppercase tracking-[0.16em] text-[var(--muted-2)]">
            Pricing
          </p>
          <h2 className="font-display mt-1 text-2xl text-[var(--ink)]">{server.pricing.label}</h2>
          <p className="mt-1 font-mono text-[10px] text-[var(--muted-2)]">{server.imageModel}</p>
          <dl className="mt-4 space-y-2 text-xs">
            {[
              ["Text input", `$${server.pricing.textInputPerMillion} / 1M tokens`],
              ["Image input", `$${server.pricing.imageInputPerMillion} / 1M tokens`],
              ["Image output", `$${server.pricing.imageOutputPerMillion} / 1M tokens`],
            ].map(([label, value]) => (
              <div
                key={label}
                className="flex items-center justify-between border-b border-[var(--border)] pb-2 last:border-b-0"
              >
                <dt className="text-[var(--muted)]">{label}</dt>
                <dd className="text-[var(--ink)]">{value}</dd>
              </div>
            ))}
          </dl>
          <p className="mt-3 text-[10px] leading-relaxed text-[var(--muted-2)]">
            Rates are read from the app configuration, which follows the OpenAI image pricing page.
            Change the model with <code className="font-mono">OPENAI_IMAGE_MODEL</code>. Costs are
            calculated from actual response tokens; there is no fixed per-image price.
          </p>
        </Card>

        <Card className="p-5">
          <h2 className="font-display text-2xl text-[var(--ink)]">Security notes</h2>
          <ul className="mt-3 space-y-2.5 text-[11px] leading-relaxed text-[var(--muted)]">
            {[
              "All OpenAI calls run in Next.js route handlers. The API key is never exposed.",
              "Uploads are validated by Sharp, resized and stripped of metadata.",
              "Image imports reject private IP addresses to prevent SSRF.",
              "Generation requests are de-duplicated by request ID and limited per user.",
              "Only explicit temporary rate limits are retried once; ambiguous failures are not retried.",
              "Generated images are labeled as AI visualizations and need manual review.",
            ].map((line) => (
              <li key={line} className="flex items-start gap-2">
                <CheckCircle2 className="mt-0.5 h-3.5 w-3.5 shrink-0 text-[var(--accent)]" />
                {line}
              </li>
            ))}
          </ul>
        </Card>

        <Card className="p-5">
          <h2 className="font-display text-2xl text-[var(--ink)]">Environment</h2>
          <p className="mt-1 text-[11px] text-[var(--muted)]">
            Set these in the server-side .env file and restart the app after changing them.
          </p>
          <pre className="mt-3 overflow-x-auto rounded-xl bg-[var(--surface-2)] p-3 font-mono text-[10px] leading-relaxed text-[var(--muted)]">
{`OPENAI_API_KEY=
OPENAI_IMAGE_MODEL=gpt-image-2.6-sunburst
OPENAI_VISION_MODEL=gpt-6.2-sol
MONGODB_URI=
R2_ACCOUNT_ID=
R2_ACCESS_KEY_ID=
R2_SECRET_ACCESS_KEY=
R2_BUCKET_NAME=
R2_PUBLIC_BASE_URL=
APP_PASSWORD=
AUTH_SECRET=`}
          </pre>
        </Card>
      </div>
    </div>
  );
}
