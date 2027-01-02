"use client";

import { RefreshCw } from "lucide-react";
import type { AiProvider } from "@/lib/types";
import { cn } from "@/lib/utils";

export type ConnectionState = "checking" | "connected" | "error";

export function AiProviderPicker({
  provider,
  onSelect,
  onRetry,
  serverImageModel,
  serverGeminiModel,
  connectionState,
  connectionMessage,
}: {
  provider: AiProvider;
  onSelect: (provider: AiProvider) => void;
  onRetry: () => void;
  serverImageModel: string;
  serverGeminiModel: string;
  connectionState: ConnectionState;
  connectionMessage: string;
}) {
  return (
    <div>
      <p className="mb-1.5 text-[10px] font-semibold uppercase tracking-[0.18em] text-[var(--muted)]">
        AI Image Provider
      </p>
      <div className="grid grid-cols-2 gap-1 rounded-xl bg-[var(--surface-2)] p-1">
        {(["openai", "gemini"] as const).map((p) => (
          <button
            key={p}
            type="button"
            aria-pressed={provider === p}
            onClick={() => onSelect(p)}
            className={cn(
              "rounded-lg px-3 py-2 text-center text-[11px] transition",
              provider === p
                ? "bg-[var(--surface)] font-semibold text-[var(--ink)] shadow-sm"
                : "text-[var(--muted)] hover:text-[var(--ink)]",
            )}
          >
            <span className="block font-medium uppercase tracking-wider">
              {p === "openai" ? "OpenAI" : "Gemini"}
            </span>
            <span className="mt-0.5 block truncate text-[9px] font-normal normal-case tracking-normal text-[var(--muted-2)]">
              {p === "openai" ? serverImageModel : serverGeminiModel}
            </span>
          </button>
        ))}
      </div>
      <div className="mt-2 flex items-start justify-between gap-2 rounded-lg border border-[var(--border)] bg-[var(--surface-2)] px-2.5 py-2">
        <div className="flex min-w-0 items-start gap-2">
          <span
            className={cn(
              "mt-1 h-2 w-2 shrink-0 rounded-full",
              connectionState === "connected"
                ? "bg-emerald-500"
                : connectionState === "error"
                  ? "bg-[var(--danger)]"
                  : "animate-pulse bg-amber-500",
            )}
          />
          <div className="min-w-0">
            <p className="text-[10px] font-medium text-[var(--ink)]">
              {connectionState === "connected"
                ? `${provider === "gemini" ? "Gemini" : "OpenAI"} connected`
                : connectionState === "error"
                  ? `${provider === "gemini" ? "Gemini" : "OpenAI"} connection issue`
                  : `Checking ${provider === "gemini" ? "Gemini" : "OpenAI"} connection`}
            </p>
            <p className="mt-0.5 text-[9px] leading-relaxed text-[var(--muted-2)]">
              {connectionMessage}
            </p>
          </div>
        </div>
        <button
          type="button"
          aria-label="Check API connection"
          title="Check API connection"
          disabled={connectionState === "checking"}
          onClick={onRetry}
          className="shrink-0 rounded-md p-1 text-[var(--muted)] hover:bg-[var(--surface-2)] disabled:opacity-50"
        >
          <RefreshCw className="h-3.5 w-3.5" />
        </button>
      </div>
    </div>
  );
}
