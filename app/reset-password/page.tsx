"use client";

import { useSearchParams, useRouter } from "next/navigation";
import { Suspense, useState } from "react";
import Link from "next/link";
import { ArrowLeft, ArrowUpRight, CheckCircle2, Eye, EyeOff, Lock } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input, Label } from "@/components/ui/input";
import { Spinner } from "@/components/ui/spinner";

function ResetPasswordForm() {
  const router = useRouter();
  const params = useSearchParams();
  const token = params.get("token") ?? "";

  const [password, setPassword] = useState("");
  const [confirm, setConfirm] = useState("");
  const [showPassword, setShowPassword] = useState(false);
  const [loading, setLoading] = useState(false);
  const [done, setDone] = useState(false);
  const [error, setError] = useState("");

  const mismatch = confirm.length > 0 && password !== confirm;

  async function submit(event: React.FormEvent) {
    event.preventDefault();
    if (!token || !password || password !== confirm) return;
    setLoading(true);
    setError("");
    try {
      const response = await fetch("/api/auth/reset-password", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ token, password }),
      });
      const data = (await response.json()) as { ok?: boolean; error?: string };
      if (!response.ok) {
        setError(data.error ?? "The password could not be reset. The link may have expired.");
        return;
      }
      setDone(true);
      setTimeout(() => router.push("/login"), 2500);
    } catch {
      setError("The server could not be reached. Please try again.");
    } finally {
      setLoading(false);
    }
  }

  if (!token) {
    return (
      <div className="text-center">
        <p className="text-sm text-[var(--danger)]">Invalid reset link. Please request a new one.</p>
        <Link href="/forgot-password" className="mt-4 inline-flex items-center gap-1.5 text-sm text-[var(--accent)] hover:underline">
          Request new link
        </Link>
      </div>
    );
  }

  if (done) {
    return (
      <div className="text-center">
        <div className="mx-auto mb-5 flex h-16 w-16 items-center justify-center rounded-full bg-emerald-500/10">
          <CheckCircle2 className="h-7 w-7 text-emerald-500" />
        </div>
        <h2 className="font-display text-3xl tracking-tight text-[var(--ink)]">Password updated</h2>
        <p className="mt-3 text-sm text-[var(--muted)]">Redirecting you to sign in…</p>
      </div>
    );
  }

  return (
    <>
      <p className="mb-3 text-[10px] font-semibold uppercase tracking-[0.22em] text-[var(--accent)]">
        Set new password
      </p>
      <h2 className="font-display text-3xl tracking-[-0.02em] text-[var(--ink)]">Reset password</h2>
      <p className="mt-2 text-sm text-[var(--muted)]">Enter your new password below.</p>

      <form onSubmit={submit} className="mt-7 space-y-5">
        <div className="space-y-1.5">
          <Label htmlFor="password">New password</Label>
          <div className="relative">
            <Lock className="absolute left-3.5 top-1/2 h-4 w-4 -translate-y-1/2 text-[var(--muted-2)]" />
            <Input
              id="password"
              type={showPassword ? "text" : "password"}
              autoFocus
              autoComplete="new-password"
              className="pl-10 pr-10"
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              placeholder="Minimum 8 characters"
              minLength={8}
              required
            />
            <button
              type="button"
              aria-label={showPassword ? "Hide password" : "Show password"}
              onClick={() => setShowPassword((v) => !v)}
              className="absolute right-3 top-1/2 -translate-y-1/2 text-[var(--muted-2)] hover:text-[var(--muted)] transition-colors"
            >
              {showPassword ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
            </button>
          </div>
        </div>

        <div className="space-y-1.5">
          <Label htmlFor="confirm">Confirm new password</Label>
          <div className="relative">
            <Lock className="absolute left-3.5 top-1/2 h-4 w-4 -translate-y-1/2 text-[var(--muted-2)]" />
            <Input
              id="confirm"
              type={showPassword ? "text" : "password"}
              autoComplete="new-password"
              className={`pl-10 ${mismatch ? "border-[var(--danger)] focus:ring-[var(--danger)]/30" : ""}`}
              value={confirm}
              onChange={(e) => setConfirm(e.target.value)}
              placeholder="Repeat your new password"
              required
            />
          </div>
          {mismatch && (
            <p className="text-[11px] text-[var(--danger)]">Passwords do not match.</p>
          )}
        </div>

        {error ? (
          <div className="rounded-xl bg-[var(--danger)]/10 px-3.5 py-3 text-xs leading-relaxed text-[var(--danger)]">
            {error}
          </div>
        ) : null}

        <Button
          type="submit"
          variant="accent"
          className="w-full"
          size="lg"
          disabled={loading || !password || password !== confirm || password.length < 8}
        >
          {loading ? <Spinner /> : null}
          {loading ? "Updating…" : "Set new password"}
        </Button>
      </form>

      <div className="mt-6 border-t border-[var(--border)] pt-5">
        <Link
          href="/login"
          className="inline-flex items-center gap-1.5 text-xs text-[var(--muted)] hover:text-[var(--ink)] transition-colors"
        >
          <ArrowLeft className="h-3.5 w-3.5" />
          Back to sign in
        </Link>
      </div>
    </>
  );
}

export default function ResetPasswordPage() {
  return (
    <div className="relative flex min-h-screen items-center justify-center overflow-hidden bg-[var(--canvas)] px-5 py-12">
      <div className="pointer-events-none absolute -left-32 top-20 h-96 w-96 rounded-full bg-[#2ac9b8]/10 blur-[100px]" />
      <div className="pointer-events-none absolute bottom-0 right-0 h-72 w-72 rounded-full bg-[#1689a2]/10 blur-[100px]" />

      <div className="glass-panel w-full max-w-md rounded-[2rem] p-6 sm:p-9">
        {/* Logo */}
        <div className="mb-8 flex items-center gap-3">
          <span className="flex h-10 w-10 items-center justify-center rounded-xl bg-gradient-to-br from-[#43e2ce] to-[#117e9e] text-white shadow-md">
            <span className="font-display text-xl">W</span>
          </span>
          <span>
            <span className="block text-base font-semibold leading-none tracking-[-0.04em] text-[var(--ink)]">WeaveVision</span>
            <span className="mt-1 block text-[9px] font-semibold uppercase tracking-[0.29em] text-[var(--accent)]">AI STUDIO</span>
          </span>
        </div>

        <Suspense fallback={<Spinner />}>
          <ResetPasswordForm />
        </Suspense>

        <p className="mt-6 flex items-center gap-2 border-t border-[var(--border)] pt-5 text-[10px] leading-relaxed text-[var(--muted-2)]">
          <ArrowUpRight className="h-3.5 w-3.5 shrink-0 text-[var(--accent)]" />
          Reset links expire after 1 hour and can only be used once.
        </p>
      </div>
    </div>
  );
}
