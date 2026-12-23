import Link from "next/link";
import { redirect } from "next/navigation";
import {
  ArrowUpRight,
  Camera,
  CheckCircle2,
  Gauge,
  Images,
  Sparkles,
} from "lucide-react";
import { PageHeader } from "@/components/page-header";
import { ToolIcon } from "@/components/tool-icon";
import { buttonVariants } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { cn } from "@/lib/utils";
import { getUserId } from "@/lib/auth";
import { DEFAULT_STYLE_REFERENCE_URL, FASHION_TOOLS } from "@/lib/options";
import { formatUsd } from "@/lib/pricing";
import { getSettings, listGenerations } from "@/lib/store";
import { summarizeUsage } from "@/lib/usage";
import { formatDateShort, truncate } from "@/lib/utils";

export const dynamic = "force-dynamic";

export default async function DashboardPage() {
  const userId = await getUserId();
  if (!userId) redirect("/login");

  const [settings, generations] = await Promise.all([
    getSettings(userId),
    listGenerations(userId),
  ]);
  const usage = summarizeUsage(generations, settings);
  const saved = generations.filter((item) => item.saved).length;
  const recent = generations.filter((item) => item.status === "completed").slice(0, 4);
  return (
    <div className="mx-auto w-full max-w-[1480px]">
      <PageHeader
        eyebrow="WeaveVision AI STUDIO · CREATIVE WORKSPACE"
        title="Create something beautifully different."
        description="A professional AI workspace for textile visualization, fashion image generation and studio-ready creative."
        actions={
          <Link href="/generate" className={cn(buttonVariants({ variant: "accent", size: "lg" }), "gap-2 shadow-[0_8px_24px_rgba(13,156,155,0.22)]")}>
            <Sparkles className="h-4 w-4" /> Explore the studio
          </Link>
        }
      />

      <section className="relative mb-8 overflow-hidden rounded-[2rem] border border-[#184052] bg-[#071b2b] text-white shadow-[0_28px_90px_rgba(5,24,39,0.2)]">
        <div className="studio-grid absolute inset-0 opacity-60" />
        <div className="absolute -left-24 top-1/3 h-72 w-72 rounded-full bg-[#1bbbab]/15 blur-[90px]" />
        <div className="absolute right-1/3 top-0 h-80 w-80 rounded-full bg-[#146f93]/20 blur-[100px]" />
        <div className="relative grid min-h-[390px] gap-8 p-6 sm:p-9 lg:grid-cols-[1.05fr_0.95fr] lg:items-center lg:p-12">
          <div className="max-w-2xl py-2">
            <div className="mb-6 inline-flex items-center gap-2 rounded-full border border-[#59d8ce]/25 bg-[#41d5c1]/10 px-3 py-1.5 text-[10px] font-semibold uppercase tracking-[0.2em] text-[#81e6da]">
              <Sparkles className="h-3.5 w-3.5" />
              WeaveVision AI STUDIO
            </div>
            <h2 className="max-w-2xl text-balance font-display text-4xl leading-[1.08] tracking-[-0.035em] text-white sm:text-5xl lg:text-[3.55rem]">
              Where textile creativity meets{" "}
              <span className="bg-gradient-to-r from-[#63e4d3] via-[#50d9c8] to-[#84cfff] bg-clip-text text-transparent">
                artificial intelligence.
              </span>
            </h2>
            <p className="mt-5 max-w-xl text-sm leading-7 text-slate-300 sm:text-base">
              Transform creative ideas into stunning visual experiences with intelligent,
              professional design tools made for the textile and fashion industry.
            </p>
            <div className="mt-8 flex flex-wrap items-center gap-3">
              <Link
                href="/generate"
                className="inline-flex h-12 items-center gap-2 rounded-full bg-gradient-to-r from-[#31c7b8] to-[#1689a2] px-6 text-sm font-semibold text-[#041c27] shadow-[0_10px_30px_rgba(49,199,184,0.22)] transition hover:-translate-y-0.5 hover:brightness-110"
              >
                <Sparkles className="h-4 w-4" />
                Create a new image
              </Link>
              <Link
                href="/templates"
                className="inline-flex h-12 items-center rounded-full border border-white/20 bg-white/[0.06] px-5 text-sm font-medium text-white transition hover:border-white/35 hover:bg-white/10"
              >
                Explore templates
              </Link>
            </div>
            <div className="mt-8 flex flex-wrap items-center gap-x-5 gap-y-2 text-[10px] uppercase tracking-[0.16em] text-slate-400">
              <span className="flex items-center gap-2"><span className="h-1.5 w-1.5 rounded-full bg-[#53dccb]" /> Product-aware AI</span>
              <span>Textile-first workflows</span>
              <span>Studio-ready output</span>
            </div>
          </div>

          <div className="relative mx-auto w-full max-w-[540px] lg:ml-auto">
            <div className="absolute -inset-4 rounded-[2rem] bg-gradient-to-tr from-[#2ac9b8]/20 via-transparent to-[#439cf1]/20 blur-2xl" />
            <div
              role="img"
              aria-label="Premium fashion studio reference with a model in a textile catalog setting"
              className="relative aspect-[1.18] overflow-hidden rounded-[1.5rem] border border-white/15 bg-cover bg-center shadow-[0_24px_70px_rgba(0,0,0,0.38)] sm:aspect-[1.3]"
              style={{ backgroundImage: `url(${DEFAULT_STYLE_REFERENCE_URL})` }}
            >
              <div className="absolute inset-0 bg-gradient-to-t from-[#051723]/80 via-[#071b2b]/10 to-[#071b2b]/15" />
              <div className="absolute inset-x-0 bottom-0 flex items-end justify-between gap-3 p-4 sm:p-5">
                <div>
                  <p className="text-[9px] font-semibold uppercase tracking-[0.22em] text-[#83e6dc]">Creative intelligence</p>
                  <p className="mt-1 text-sm font-medium text-white sm:text-base">From textile detail to campaign-ready imagery</p>
                </div>
                <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full border border-white/20 bg-white/10 text-[#81e6da] backdrop-blur-xl">
                  <Camera className="h-4 w-4" />
                </span>
              </div>
              <div className="absolute right-3 top-3 flex items-center gap-2 rounded-full border border-white/15 bg-[#061a27]/70 px-3 py-1.5 text-[9px] font-medium uppercase tracking-[0.15em] text-white backdrop-blur-xl sm:right-4 sm:top-4">
                <span className="h-1.5 w-1.5 rounded-full bg-[#5de0ce] shadow-[0_0_10px_#5de0ce]" />
                AI-powered studio
              </div>
            </div>
          </div>
        </div>
      </section>

      <section className="mb-6 grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
        {[
          {
            label: "Images generated",
            value: String(usage.totals.images),
            note: `${usage.totals.generations} completed generations`,
            icon: Images,
          },
          {
            label: "Spend today",
            value: formatUsd(usage.today.costUsd),
            note: `Limit ${formatUsd(settings.dailyLimitUsd)} per day`,
            icon: Gauge,
          },
          {
            label: "Saved to gallery",
            value: String(saved),
            note: "Ready for your review",
            icon: CheckCircle2,
          },
          {
            label: "Average per image",
            value: formatUsd(usage.totals.averageCostUsd),
            note: "Calculated from API token usage",
            icon: Camera,
          },
        ].map((stat) => (
          <Card key={stat.label} className="group p-5 transition-all duration-300 hover:-translate-y-1 hover:shadow-[0_18px_40px_rgba(8,28,44,0.1)]">
            <div className="flex items-start justify-between">
              <p className="text-[10px] font-semibold uppercase tracking-[0.18em] text-[var(--muted-2)]">
                {stat.label}
              </p>
              <span className="flex h-9 w-9 items-center justify-center rounded-xl bg-[var(--accent-soft)] text-[var(--accent)] transition group-hover:scale-105">
                <stat.icon className="h-4 w-4" />
              </span>
            </div>
            <p className="font-display mt-3 text-3xl text-[var(--ink)]">{stat.value}</p>
            <p className="mt-1 text-[11px] text-[var(--muted-2)]">{stat.note}</p>
          </Card>
        ))}
      </section>

      <section className="mb-10 grid gap-4 md:grid-cols-3">
        {[
          {
            icon: CheckCircle2,
            eyebrow: "Product-aware",
            title: "Respect the original textile",
            description: "Keep colour, border, pallu and motifs at the heart of every reference-based image.",
          },
          {
            icon: Sparkles,
            eyebrow: "Creative control",
            title: "Shape the complete look",
            description: "Choose the model, studio, pose and lighting with curated fashion workflows.",
          },
          {
            icon: Images,
            eyebrow: "Studio-ready",
            title: "Create, review and refine",
            description: "Preview results, track actual usage and organize approved images in your gallery.",
          },
        ].map((feature) => (
          <Card key={feature.title} className="group flex gap-4 p-5 transition-all duration-300 hover:-translate-y-1 hover:shadow-[0_18px_40px_rgba(8,28,44,0.09)]">
            <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-[var(--accent-soft)] text-[var(--accent)] transition group-hover:bg-[var(--accent)] group-hover:text-white">
              <feature.icon className="h-[18px] w-[18px]" />
            </span>
            <div>
              <p className="text-[9px] font-semibold uppercase tracking-[0.18em] text-[var(--accent)]">{feature.eyebrow}</p>
              <h3 className="mt-1.5 text-sm font-semibold text-[var(--ink)]">{feature.title}</h3>
              <p className="mt-1.5 text-xs leading-relaxed text-[var(--muted)]">{feature.description}</p>
            </div>
          </Card>
        ))}
      </section>

      <section className="mb-10">
        <div className="mb-4 flex items-end justify-between gap-3">
          <div>
            <p className="text-[10px] font-semibold uppercase tracking-[0.2em] text-[var(--accent)]">
              Fashion tools
            </p>
            <h2 className="font-display mt-1 text-2xl text-[var(--ink)]">Pick a workflow</h2>
          </div>
          <Link href="/templates" className="text-xs text-[var(--muted)] underline-offset-4 hover:underline">
            Manage templates
          </Link>
        </div>
        <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3">
          {FASHION_TOOLS.map((tool) => (
            <Link
              key={tool.id}
              href={
                tool.id === "bulk-catalog"
                  ? "/bulk"
                  : `/generate?template=${tool.templateId}&tool=${tool.id}`
              }
              className="group rounded-2xl border border-[var(--border)] bg-[var(--surface)] p-5 transition-all hover:-translate-y-0.5 hover:border-[var(--border-strong)] hover:shadow-md"
            >
              <div className="flex items-start justify-between">
                <span className="flex h-10 w-10 items-center justify-center rounded-xl bg-[var(--surface-2)] text-[var(--accent)] transition group-hover:bg-[var(--accent-soft)]">
                  <ToolIcon name={tool.icon} className="h-[18px] w-[18px]" />
                </span>
                <ArrowUpRight className="h-4 w-4 text-[var(--muted-2)] transition group-hover:text-[var(--accent)]" />
              </div>
              <h3 className="mt-4 text-sm font-semibold text-[var(--ink)]">{tool.name}</h3>
              <p className="mt-1 text-xs leading-relaxed text-[var(--muted)]">{tool.description}</p>
            </Link>
          ))}
        </div>
      </section>

      <section>
        <div className="mb-4 flex items-end justify-between gap-3">
          <h2 className="font-display text-2xl text-[var(--ink)]">Recent work</h2>
          <Link href="/history" className="text-xs text-[var(--muted)] underline-offset-4 hover:underline">
            All generations
          </Link>
        </div>
        {recent.length === 0 ? (
          <Card className="flex flex-col items-center justify-center px-6 py-14 text-center">
            <span className="flex h-12 w-12 items-center justify-center rounded-full bg-[var(--accent-soft)] text-[var(--accent-strong)]">
              <Sparkles className="h-5 w-5" />
            </span>
            <p className="mt-4 font-display text-xl text-[var(--ink)]">Your first catalog image starts here.</p>
            <p className="mt-1 max-w-sm text-sm text-[var(--muted)]">
              Upload a saree photograph and use the default black mannequin template.
            </p>
            <Link
              href="/generate"
              className="mt-5 inline-flex items-center gap-2 rounded-full bg-[var(--ink)] px-5 py-2.5 text-sm text-[var(--canvas)]"
            >
              Open the studio <ArrowUpRight className="h-4 w-4" />
            </Link>
          </Card>
        ) : (
          <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
            {recent.map((item) => (
              <Link
                key={item.id}
                href={`/generate?reuse=${item.id}`}
                className="group overflow-hidden rounded-2xl border border-[var(--border)] bg-[var(--surface)]"
              >
                <div className="relative aspect-[4/5] overflow-hidden bg-[var(--surface-2)]">
                  {/* eslint-disable-next-line @next/next/no-img-element */}
                  <img
                    src={item.generatedImageUrls[0]}
                    alt="Generated fashion photograph"
                    className="h-full w-full object-cover transition duration-500 group-hover:scale-[1.03]"
                  />
                  <span className="absolute left-2 top-2 rounded-full bg-black/55 px-2 py-0.5 text-[9px] uppercase tracking-[0.12em] text-white backdrop-blur">
                    AI image
                  </span>
                </div>
                <div className="p-3.5">
                  <p className="truncate text-xs font-medium text-[var(--ink)]">
                    {item.settings.templateName}
                  </p>
                  <p className="mt-1 line-clamp-2 text-[11px] leading-relaxed text-[var(--muted-2)]">
                    {truncate(item.prompt, 90)}
                  </p>
                  <p className="mt-2 text-[10px] uppercase tracking-[0.14em] text-[var(--muted-2)]">
                    {formatDateShort(item.createdAt)} · {item.costUsd ? formatUsd(item.costUsd) : "—"}
                  </p>
                </div>
              </Link>
            ))}
          </div>
        )}
      </section>
    </div>
  );
}
