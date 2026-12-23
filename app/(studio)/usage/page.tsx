/* eslint-disable @next/next/no-img-element */
import Link from "next/link";
import { redirect } from "next/navigation";
import { ArrowUpRight, Gauge, IndianRupee, Info, Wallet } from "lucide-react";
import { PageHeader } from "@/components/page-header";
import { Badge } from "@/components/ui/badge";
import { buttonVariants } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { getUserId } from "@/lib/auth";
import { imageModel } from "@/lib/openai";
import {
  formatInr,
  formatUsd,
  getImageModelPricing,
  imageModelLabel,
} from "@/lib/pricing";
import { getSettings, listGenerations } from "@/lib/store";
import { summarizeUsage } from "@/lib/usage";
import { cn, formatDateShort, formatDateTime } from "@/lib/utils";

export const dynamic = "force-dynamic";

export default async function UsagePage() {
  const userId = await getUserId();
  if (!userId) redirect("/login");

  const [settings, generations] = await Promise.all([
    getSettings(userId),
    listGenerations(userId),
  ]);
  const usage = summarizeUsage(generations, settings);
  const pricing = getImageModelPricing(imageModel());
  const completed = generations.filter((item) => item.status === "completed");
  const maxDaily = Math.max(0.000001, ...usage.series.map((entry) => entry.costUsd));

  const tokens = completed.reduce(
    (totals, item) => {
      totals.text += item.usage.textInputTokens ?? 0;
      totals.image += item.usage.imageInputTokens ?? 0;
      totals.output += item.usage.outputTokens ?? 0;
      totals.total += item.usage.totalTokens ?? 0;
      return totals;
    },
    { text: 0, image: 0, output: 0, total: 0 },
  );

  const dailyPercent =
    settings.dailyLimitUsd > 0 ? Math.min(100, (usage.today.costUsd / settings.dailyLimitUsd) * 100) : 0;
  const monthlyPercent =
    settings.monthlyLimitUsd > 0
      ? Math.min(100, (usage.month.costUsd / settings.monthlyLimitUsd) * 100)
      : 0;

  return (
    <div>
      <PageHeader
        eyebrow="Cost control"
        title="API usage and spend."
        description="Costs are calculated from the token usage that OpenAI returns. Estimates are shown before generation; actual usage is stored after it."
        actions={
          <Link href="/settings" className={cn(buttonVariants({ variant: "outline", size: "sm" }), "gap-1.5")}>
            <Wallet className="h-3.5 w-3.5" />
            Spending limits
          </Link>
        }
      />

      <section className="mb-4 grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
        {[
          {
            label: "Total expenditure",
            value: formatUsd(usage.totals.costUsd),
            note: `≈ ${formatInr(usage.totals.costInr)}`,
            icon: IndianRupee,
          },
          {
            label: "Today",
            value: formatUsd(usage.today.costUsd),
            note: `${formatUsd(usage.today.remainingUsd)} left of ${formatUsd(settings.dailyLimitUsd)}`,
            icon: Gauge,
          },
          {
            label: "This month",
            value: formatUsd(usage.month.costUsd),
            note: `${formatUsd(usage.month.remainingUsd)} left of ${formatUsd(settings.monthlyLimitUsd)}`,
            icon: Wallet,
          },
          {
            label: "Average per image",
            value: formatUsd(usage.totals.averageCostUsd),
            note: `${usage.totals.images} images · ${usage.totals.tokens.toLocaleString()} tokens`,
            icon: Info,
          },
        ].map((stat) => (
          <Card key={stat.label} className="p-5">
            <div className="flex items-start justify-between">
              <p className="text-[10px] font-semibold uppercase tracking-[0.16em] text-[var(--muted-2)]">
                {stat.label}
              </p>
              <stat.icon className="h-4 w-4 text-[var(--accent)]" />
            </div>
            <p className="font-display mt-2.5 text-3xl text-[var(--ink)]">{stat.value}</p>
            <p className="mt-1 text-[10px] text-[var(--muted-2)]">{stat.note}</p>
          </Card>
        ))}
      </section>

      <div className="mb-4 grid gap-4 lg:grid-cols-[1.5fr_1fr]">
        <Card className="p-5">
          <div className="mb-5 flex items-center justify-between">
            <div>
              <p className="text-[10px] font-semibold uppercase tracking-[0.16em] text-[var(--muted-2)]">
                Last 14 days
              </p>
              <h2 className="font-display mt-1 text-2xl text-[var(--ink)]">Daily spend</h2>
            </div>
            <Badge variant="outline">USD</Badge>
          </div>
          <div className="flex h-48 items-end gap-1.5">
            {usage.series.map((entry) => (
              <div key={entry.date} className="group flex min-w-0 flex-1 flex-col items-center justify-end gap-1.5">
                <span className="text-[8px] text-[var(--muted-2)] opacity-0 transition group-hover:opacity-100">
                  {formatUsd(entry.costUsd)}
                </span>
                <div
                  className={cn(
                    "w-full rounded-t-md transition",
                    entry.costUsd > 0 ? "bg-[var(--accent)]" : "bg-[var(--border)]",
                  )}
                  style={{
                    height: `${entry.costUsd > 0 ? Math.max(4, (entry.costUsd / maxDaily) * 100) : 2}%`,
                  }}
                  title={`${entry.date}: ${formatUsd(entry.costUsd)} · ${entry.images} images`}
                />
                <span className="text-[8px] text-[var(--muted-2)]">{formatDateShort(entry.date)}</span>
              </div>
            ))}
          </div>
          <p className="mt-4 text-[10px] leading-relaxed text-[var(--muted-2)]">
            Every bar uses stored actual cost. Failed generations are excluded. The chart does not
            include OpenAI account-level charges outside this app.
          </p>
        </Card>

        <Card className="p-5">
          <p className="text-[10px] font-semibold uppercase tracking-[0.16em] text-[var(--muted-2)]">
            Limits
          </p>
          <h2 className="font-display mt-1 text-2xl text-[var(--ink)]">Spending guards</h2>
          <div className="mt-5 space-y-5">
            <div>
              <div className="mb-1.5 flex items-center justify-between text-[11px]">
                <span className="text-[var(--muted)]">Daily</span>
                <span className="text-[var(--ink)]">
                  {formatUsd(usage.today.costUsd)} / {formatUsd(settings.dailyLimitUsd)}
                </span>
              </div>
              <div className="h-2 overflow-hidden rounded-full bg-[var(--surface-2)]">
                <div
                  className={cn(
                    "h-full rounded-full transition",
                    dailyPercent > 85 ? "bg-amber-500" : "bg-[var(--accent)]",
                  )}
                  style={{ width: `${dailyPercent}%` }}
                />
              </div>
            </div>
            <div>
              <div className="mb-1.5 flex items-center justify-between text-[11px]">
                <span className="text-[var(--muted)]">Monthly</span>
                <span className="text-[var(--ink)]">
                  {formatUsd(usage.month.costUsd)} / {formatUsd(settings.monthlyLimitUsd)}
                </span>
              </div>
              <div className="h-2 overflow-hidden rounded-full bg-[var(--surface-2)]">
                <div
                  className={cn(
                    "h-full rounded-full transition",
                    monthlyPercent > 85 ? "bg-amber-500" : "bg-[var(--accent)]",
                  )}
                  style={{ width: `${monthlyPercent}%` }}
                />
              </div>
            </div>
          </div>
          <div className="mt-5 rounded-xl bg-[var(--surface-2)] p-3">
            <p className="text-[10px] font-semibold uppercase tracking-[0.14em] text-[var(--muted)]">
              Selected model
            </p>
            <p className="mt-1 text-xs text-[var(--ink)]">{imageModelLabel(imageModel())}</p>
            <p className="mt-1 font-mono text-[10px] text-[var(--muted-2)]">{imageModel()}</p>
            <dl className="mt-3 space-y-1 text-[10px] text-[var(--muted)]">
              <div className="flex justify-between">
                <dt>Text input</dt>
                <dd>${pricing.textInputPerMillion} / 1M</dd>
              </div>
              <div className="flex justify-between">
                <dt>Image input</dt>
                <dd>${pricing.imageInputPerMillion} / 1M</dd>
              </div>
              <div className="flex justify-between">
                <dt>Image output</dt>
                <dd>${pricing.imageOutputPerMillion} / 1M</dd>
              </div>
            </dl>
          </div>
          <p className="mt-3 text-[10px] leading-relaxed text-[var(--muted-2)]">
            The app blocks a new generation when its estimate would exceed either limit.
          </p>
        </Card>
      </div>

      <div className="grid gap-4 lg:grid-cols-[1fr_1.6fr]">
        <Card className="p-5">
          <p className="text-[10px] font-semibold uppercase tracking-[0.16em] text-[var(--muted-2)]">
            Token ledger
          </p>
          <h2 className="font-display mt-1 text-2xl text-[var(--ink)]">Provider usage</h2>
          <dl className="mt-4 space-y-2.5 text-xs">
            {[
              ["Text input tokens", tokens.text],
              ["Image input tokens", tokens.image],
              ["Image output tokens", tokens.output],
              ["Total tokens", tokens.total],
              ["Completed generations", usage.totals.generations],
              ["Failed generations", usage.totals.failed],
              ["Generated images", usage.totals.images],
            ].map(([label, value]) => (
              <div key={String(label)} className="flex items-center justify-between border-b border-[var(--border)] pb-2">
                <dt className="text-[var(--muted)]">{label}</dt>
                <dd className="font-medium text-[var(--ink)]">
                  {typeof value === "number" ? value.toLocaleString() : value}
                </dd>
              </div>
            ))}
          </dl>
          <p className="mt-4 flex items-start gap-1.5 text-[10px] leading-relaxed text-[var(--muted-2)]">
            <Info className="mt-0.5 h-3 w-3 shrink-0" />
            Token counts come from the API response. If a provider response has no usage block, the
            stored cost is marked as an estimate in that generation.
          </p>
        </Card>

        <Card className="overflow-hidden">
          <div className="flex items-center justify-between border-b border-[var(--border)] px-5 py-3.5">
            <h2 className="font-display text-xl text-[var(--ink)]">Recent generations</h2>
            <Link href="/history" className="text-[10px] text-[var(--muted)] underline-offset-4 hover:underline">
              Full history
            </Link>
          </div>
          {usage.totals.generations + usage.totals.failed === 0 ? (
            <div className="flex flex-col items-center px-5 py-16 text-center">
              <Gauge className="h-6 w-6 text-[var(--muted-2)]" />
              <p className="font-display mt-3 text-xl text-[var(--ink)]">No usage yet.</p>
              <p className="mt-1 text-xs text-[var(--muted)]">
                Your first generation will appear here with its token cost.
              </p>
            </div>
          ) : (
            <div className="divide-y divide-[var(--border)]">
              {generations.slice(0, 8).map((item) => (
                <Link
                  key={item.id}
                  href={`/history?open=${item.id}`}
                  className="flex items-center gap-3 px-4 py-3 transition hover:bg-[var(--surface-2)]/60"
                >
                  <div className="h-12 w-10 shrink-0 overflow-hidden rounded-lg bg-[var(--surface-2)]">
                    {item.generatedImageUrls[0] ? (
                      <img src={item.generatedImageUrls[0]} alt="" className="h-full w-full object-cover" />
                    ) : (
                      <span className="flex h-full w-full items-center justify-center text-[var(--muted-2)]">
                        <Gauge className="h-3.5 w-3.5" />
                      </span>
                    )}
                  </div>
                  <div className="min-w-0 flex-1">
                    <p className="truncate text-xs font-medium text-[var(--ink)]">
                      {item.settings.templateName ?? "Generation"}
                    </p>
                    <p className="mt-0.5 text-[10px] text-[var(--muted-2)]">
                      {formatDateTime(item.createdAt)} · {item.generatedImageUrls.length} image
                      {item.generatedImageUrls.length === 1 ? "" : "s"}
                    </p>
                  </div>
                  <div className="text-right">
                    <p className="text-xs font-medium text-[var(--ink)]">
                      {item.status === "completed" ? formatUsd(item.costUsd) : "—"}
                    </p>
                    <p className="text-[9px] uppercase tracking-wider text-[var(--muted-2)]">
                      {item.status}
                    </p>
                  </div>
                  <ArrowUpRight className="h-3.5 w-3.5 text-[var(--muted-2)]" />
                </Link>
              ))}
            </div>
          )}
        </Card>
      </div>
    </div>
  );
}
