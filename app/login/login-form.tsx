"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";
import { ArrowRight, Lock } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input, Label } from "@/components/ui/input";
import { Spinner } from "@/components/ui/spinner";

export function LoginForm() {
  const router = useRouter();
  const [password, setPassword] = useState("");
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(false);

  async function submit(event: React.FormEvent) {
    event.preventDefault();
    setLoading(true);
    setError("");
    try {
      const response = await fetch("/api/auth/login", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ password }),
      });
      const data = (await response.json()) as { error?: string };
      if (!response.ok) {
        setError(data.error ?? "Sign in failed.");
        return;
      }
      router.push("/");
      router.refresh();
    } catch {
      setError("The server could not be reached.");
    } finally {
      setLoading(false);
    }
  }

  return (
    <form onSubmit={submit} className="mt-8 space-y-4">
      <div className="space-y-1.5">
        <Label htmlFor="password">Studio password</Label>
        <div className="relative">
          <Lock className="absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-[var(--muted-2)]" />
          <Input
            id="password"
            type="password"
            autoFocus
            autoComplete="current-password"
            className="pl-10"
            value={password}
            onChange={(event) => setPassword(event.target.value)}
            placeholder="Your APP_PASSWORD"
            required
          />
        </div>
      </div>
      {error ? (
        <p className="rounded-xl bg-[var(--danger)]/10 px-3 py-2 text-xs text-[var(--danger)]">
          {error}
        </p>
      ) : null}
      <Button type="submit" className="w-full" size="lg" disabled={loading || !password}>
        {loading ? <Spinner /> : null}
        Enter studio
        {!loading ? <ArrowRight className="h-4 w-4" /> : null}
      </Button>
    </form>
  );
}
