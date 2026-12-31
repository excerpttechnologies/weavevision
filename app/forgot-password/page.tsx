"use client";

import { useState } from "react";
import Link from "next/link";
import { ArrowLeft, ArrowUpRight, Mail, Sparkles } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input, Label } from "@/components/ui/input";
import { Spinner } from "@/components/ui/spinner";

export default function ForgotPasswordPage() {
  const [email, setEmail] = useState("");
  const [loading, setLoading] = useState(false);
  const [sent, setSent] = useState(false);
  const [error, setError] = useState("");

  async function submit(event: React.FormEvent) {
    event.preventDefault();
    if (!email.trim()) return;
    setLoading(true);
    setError("");
    try {
      const response = await fetch("/api/auth/forgot-password", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ email: email.trim() }),
      });
      const data = (await response.json()) as { ok?: boolean; error?: string };
      if (!response.ok) {
        setError(data.error ?? "Something went wrong. Please try again.");
        return;
      }
      setSent(true);
    } catch {
      setError("The server could not be reached. Please try again.");
    } finally {
      setLoading(false);
    }
  }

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

        {sent ? (
          <div className="text-center">
            <div className="mx-auto mb-5 flex h-16 w-16 items-center justify-center rounded-full bg-[var(--accent-soft)]">
              <Mail className="h-7 w-7 text-[var(--accent)]" />
            </div>
            <h2 className="font-display text-3xl tracking-tight text-[var(--ink)]">Check your inbox</h2>
            <p className="mt-3 text-sm leading-relaxed text-[var(--muted)]">
              If that email is registered, a reset link has been sent.
              If email delivery is not configured, the link will appear in the server log.
            </p>
            <Link
              href="/login"
              className="mt-6 inline-flex items-center gap-2 text-sm font-medium text-[var(--accent)] hover:underline"
            >
              <ArrowLeft className="h-4 w-4" />
              Back to sign in
            </Link>
          </div>
        ) : (
          <>
            <p className="mb-3 text-[10px] font-semibold uppercase tracking-[0.22em] text-[var(--accent)]">
              Password recovery
            </p>
            <h2 className="font-display text-3xl tracking-[-0.02em] text-[var(--ink)]">Forgot password?</h2>
            <p className="mt-2 text-sm text-[var(--muted)]">
              Enter your registered email and we will send you a reset link.
            </p>

            <form onSubmit={submit} className="mt-7 space-y-5">
              <div className="space-y-1.5">
                <Label htmlFor="email">Email address</Label>
                <div className="relative">
                  <Mail className="absolute left-3.5 top-1/2 h-4 w-4 -translate-y-1/2 text-[var(--muted-2)]" />
                  <Input
                    id="email"
                    type="email"
                    autoFocus
                    autoComplete="email"
                    className="pl-10"
                    value={email}
                    onChange={(e) => setEmail(e.target.value)}
                    placeholder="you@example.com"
                    required
                  />
                </div>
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
                disabled={loading || !email.trim()}
              >
                {loading ? <Spinner /> : null}
                {loading ? "Sending…" : "Send reset link"}
              </Button>
            </form>

            <div className="mt-6 flex items-center justify-between border-t border-[var(--border)] pt-5">
              <Link
                href="/login"
                className="inline-flex items-center gap-1.5 text-xs text-[var(--muted)] hover:text-[var(--ink)] transition-colors"
              >
                <ArrowLeft className="h-3.5 w-3.5" />
                Back to sign in
              </Link>
            </div>
          </>
        )}

        <p className="mt-6 flex items-center gap-2 border-t border-[var(--border)] pt-5 text-[10px] leading-relaxed text-[var(--muted-2)]">
          <ArrowUpRight className="h-3.5 w-3.5 shrink-0 text-[var(--accent)]" />
          Reset links expire after 1 hour and can only be used once.
        </p>
      </div>
    </div>
  );
}
