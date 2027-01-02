"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";
import { ArrowRight, Eye, EyeOff, Lock, Mail } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input, Label } from "@/components/ui/input";
import { Spinner } from "@/components/ui/spinner";
import { cn } from "@/lib/utils";

export function LoginForm({ isLegacyMode }: { isLegacyMode?: boolean }) {
  const router = useRouter();
  const [identifier, setIdentifier] = useState("");
  const [password, setPassword] = useState("");
  const [rememberMe, setRememberMe] = useState(false);
  const [showPassword, setShowPassword] = useState(false);
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(false);

  async function submit(event: React.FormEvent) {
    event.preventDefault();
    if (!identifier.trim() || !password) return;
    setLoading(true);
    setError("");

    try {
      const response = await fetch("/api/auth/login", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          identifier: isLegacyMode ? "__legacy__" : identifier.trim(),
          password,
          rememberMe,
        }),
      });
      const data = (await response.json()) as {
        ok?: boolean;
        error?: string;
        mustChangePassword?: boolean;
        user?: { role?: "admin" | "user" | "bulk" };
      };
      if (!response.ok) {
        setError(data.error ?? "Sign in failed. Please check your credentials.");
        return;
      }
      const role = data.user?.role;
      if (role === "bulk") {
        router.push("/bulk");
      } else if (data.mustChangePassword) {
        router.push("/settings?tab=password&notice=change");
      } else {
        router.push("/generate");
      }
      router.refresh();
    } catch {
      setError("The server could not be reached. Please try again.");
    } finally {
      setLoading(false);
    }
  }

  return (
    <form onSubmit={submit} className="mt-8 space-y-5">
      {/* Email / Username field */}
      {!isLegacyMode && (
        <div className="space-y-1.5">
          <Label htmlFor="identifier">Email or username</Label>
          <div className="relative">
            <Mail className="absolute left-3.5 top-1/2 h-4 w-4 -translate-y-1/2 text-[var(--muted-2)]" />
            <Input
              id="identifier"
              type="text"
              autoFocus
              autoComplete="username email"
              className="pl-10"
              value={identifier}
              onChange={(e) => setIdentifier(e.target.value)}
              placeholder="you@example.com or username"
              required
            />
          </div>
        </div>
      )}

      {/* Password field */}
      <div className="space-y-1.5">
        <div className="flex items-center justify-between">
          <Label htmlFor="password">Password</Label>
          {!isLegacyMode && (
            <a
              href="/forgot-password"
              className="text-[11px] font-medium text-[var(--accent)] hover:underline"
            >
              Forgot password?
            </a>
          )}
        </div>
        <div className="relative">
          <Lock className="absolute left-3.5 top-1/2 h-4 w-4 -translate-y-1/2 text-[var(--muted-2)]" />
          <Input
            id="password"
            type={showPassword ? "text" : "password"}
            autoFocus={isLegacyMode}
            autoComplete="current-password"
            className="pl-10 pr-10"
            value={password}
            onChange={(e) => setPassword(e.target.value)}
            placeholder={isLegacyMode ? "Studio password" : "Your password"}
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

      {/* Remember me */}
      {!isLegacyMode && (
        <label className="flex cursor-pointer items-center gap-2.5">
          <div
            role="checkbox"
            aria-checked={rememberMe}
            tabIndex={0}
            onKeyDown={(e) => e.key === " " && setRememberMe((v) => !v)}
            onClick={() => setRememberMe((v) => !v)}
            className={cn(
              "flex h-4.5 w-4.5 h-[18px] w-[18px] shrink-0 items-center justify-center rounded border transition-colors cursor-pointer focus:outline-none focus:ring-2 focus:ring-[var(--ring)]",
              rememberMe
                ? "border-[var(--accent)] bg-[var(--accent)]"
                : "border-[var(--border-strong)] bg-[var(--surface)]",
            )}
          >
            {rememberMe && (
              <svg viewBox="0 0 12 10" className="h-2.5 w-2.5 text-white" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                <polyline points="1,5 4.5,8.5 11,1" />
              </svg>
            )}
          </div>
          <span className="text-xs text-[var(--muted)]">Remember me for 30 days</span>
        </label>
      )}

      {/* Error */}
      {error ? (
        <div className="rounded-xl bg-[var(--danger)]/10 px-3.5 py-3 text-xs leading-relaxed text-[var(--danger)]">
          {error}
        </div>
      ) : null}

      {/* Submit */}
      <Button
        type="submit"
        variant="accent"
        className="w-full"
        size="lg"
        disabled={loading || (!isLegacyMode && !identifier.trim()) || !password}
      >
        {loading ? <Spinner /> : null}
        {loading ? "Signing in…" : "Sign in"}
        {!loading ? <ArrowRight className="h-4 w-4" /> : null}
      </Button>
    </form>
  );
}
