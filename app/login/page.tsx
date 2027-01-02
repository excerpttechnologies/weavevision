import { redirect } from "next/navigation";
import { ArrowUpRight, Sparkles } from "lucide-react";
import { getAccessIdentity, landingPathForRole } from "@/lib/access";
import { LoginForm } from "./login-form";

export const dynamic = "force-dynamic";

/** True when the app is running in legacy single-password mode (APP_PASSWORD env var). */
function isLegacyMode() {
  return Boolean(process.env.APP_PASSWORD?.trim());
}

export default async function LoginPage() {
  const identity = await getAccessIdentity();
  if (identity) redirect(landingPathForRole(identity.role));

  const legacy = isLegacyMode();

  return (
    <div className="relative grid min-h-screen overflow-hidden bg-[var(--canvas)] lg:grid-cols-[1.08fr_0.92fr]">
      {/* Ambient glows */}
      <div className="pointer-events-none absolute -left-32 top-20 h-96 w-96 rounded-full bg-[#2ac9b8]/10 blur-[100px]" />
      <div className="pointer-events-none absolute bottom-0 right-0 h-96 w-96 rounded-full bg-[#1689a2]/10 blur-[110px]" />

      {/* ── LEFT — Branding panel ─────────────────────────────────────────── */}
      <div className="relative hidden overflow-hidden bg-[#071b2b] p-10 text-white lg:flex lg:min-h-screen lg:flex-col lg:justify-between xl:p-14">
        {/* Grid overlay */}
        <div className="studio-grid absolute inset-0 opacity-60" />
        {/* Fabric hero image */}
        <div
          className="absolute inset-0 bg-cover bg-center opacity-25"
          style={{
            backgroundImage:
              "url(https://5.imimg.com/data5/SELLER/Default/2024/3/397890291/IN/LK/ZB/98782243/8-1000x1000.jpeg)",
          }}
        />
        {/* Dark gradient */}
        <div className="absolute inset-0 bg-gradient-to-br from-[#071b2b]/95 via-[#071b2b]/70 to-[#0b5260]/55" />

        {/* Logo */}
        <div className="relative flex items-center gap-3">
          <span className="flex h-11 w-11 items-center justify-center rounded-xl bg-gradient-to-br from-[#43e2ce] to-[#117e9e] text-white shadow-[0_8px_24px_rgba(20,170,169,0.28)]">
            <span className="font-display text-xl">W</span>
          </span>
          <span>
            <span className="block text-lg font-semibold leading-none tracking-[-0.04em]">WeaveVision</span>
            <span className="mt-1 block text-[9px] font-semibold uppercase tracking-[0.29em] text-[#68d7cc]">AI STUDIO</span>
          </span>
        </div>

        {/* Hero text */}
        <div className="relative max-w-2xl pb-8">
          <span className="mb-5 inline-flex items-center gap-2 rounded-full border border-[#59d8ce]/25 bg-[#41d5c1]/10 px-3 py-1.5 text-[10px] font-semibold uppercase tracking-[0.2em] text-[#81e6da]">
            <Sparkles className="h-3.5 w-3.5" /> Fashion, woven with intelligence
          </span>
          <h1 className="font-display text-balance text-5xl leading-[1.05] tracking-[-0.035em] xl:text-6xl">
            Transform your creative ideas into stunning visuals.
          </h1>
          <p className="mt-5 max-w-lg text-sm leading-7 text-slate-300">
            AI-powered image generation for textile and fashion — catalog-ready visuals,
            product storytelling and creative direction in one intelligent studio.
          </p>
          <div className="mt-8 flex flex-wrap gap-2 text-[10px] uppercase tracking-[0.15em] text-slate-300">
            {["Textile-first AI", "OpenAI · Gemini", "Studio-ready visuals", "Creative control"].map((item) => (
              <span
                key={item}
                className="rounded-full border border-white/15 bg-white/[0.06] px-3 py-2 backdrop-blur-xl"
              >
                {item}
              </span>
            ))}
          </div>
        </div>

        <div className="relative flex items-center gap-3 text-[10px] uppercase tracking-[0.2em] opacity-50">
          <span className="h-px w-10 bg-current" />
          Made for textile and fashion creativity
        </div>
      </div>

      {/* ── RIGHT — Login form ────────────────────────────────────────────── */}
      <div className="relative flex min-h-screen items-center justify-center px-5 py-12 sm:px-8">
        <div className="glass-panel w-full max-w-md rounded-[2rem] p-6 sm:p-9">

          {/* Mobile logo */}
          <div className="mb-9 flex items-center gap-3 lg:hidden">
            <span className="flex h-10 w-10 items-center justify-center rounded-xl bg-gradient-to-br from-[#43e2ce] to-[#117e9e] text-white shadow-md">
              <span className="font-display text-xl">W</span>
            </span>
            <span>
              <span className="block text-base font-semibold leading-none tracking-[-0.04em] text-[var(--ink)]">WeaveVision</span>
              <span className="mt-1 block text-[9px] font-semibold uppercase tracking-[0.29em] text-[var(--accent)]">
                AI STUDIO
              </span>
            </span>
          </div>

          {/* Heading */}
          <p className="mb-3 text-[10px] font-semibold uppercase tracking-[0.22em] text-[var(--accent)]">
            Your creative workspace
          </p>
          <h2 className="font-display text-4xl tracking-[-0.025em] text-[var(--ink)]">
            Welcome back
          </h2>
          <p className="mt-2 text-sm text-[var(--muted)]">
            {legacy
              ? "Enter the studio password to continue."
              : "Sign in to continue to WeaveVision AI STUDIO."}
          </p>

          {/* Form */}
          <LoginForm isLegacyMode={legacy} />

          {/* Footer note */}
          <p className="mt-7 flex items-center gap-2 border-t border-[var(--border)] pt-5 text-[10px] leading-relaxed text-[var(--muted-2)]">
            <ArrowUpRight className="h-3.5 w-3.5 shrink-0 text-[var(--accent)]" />
            Secure access to your AI creative workspace. API keys never reach the browser.
          </p>
        </div>
      </div>
    </div>
  );
}
