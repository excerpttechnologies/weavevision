"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useRef, useState } from "react";
import {
  ChevronDown,
  KeyRound,
  Layers,
  LogOut,
  Settings,
  ShieldCheck,
  User,
} from "lucide-react";
import { cn } from "@/lib/utils";

type UserInfo = {
  id: string;
  fullName: string;
  email: string;
  username: string;
  role: "admin" | "user" | "bulk";
};

export function UserMenu() {
  const router = useRouter();
  const [user, setUser] = useState<UserInfo | null>(null);
  const [open, setOpen] = useState(false);
  const [loggingOut, setLoggingOut] = useState(false);
  const ref = useRef<HTMLDivElement>(null);

  useEffect(() => {
    void fetch("/api/auth/me")
      .then((r) => (r.ok ? r.json() : null))
      .then((data: { user?: UserInfo } | null) => {
        if (data?.user) setUser(data.user);
      })
      .catch(() => undefined);
  }, []);

  // Close on outside click
  useEffect(() => {
    if (!open) return;
    function handler(e: MouseEvent) {
      if (ref.current && !ref.current.contains(e.target as Node)) setOpen(false);
    }
    document.addEventListener("mousedown", handler);
    return () => document.removeEventListener("mousedown", handler);
  }, [open]);

  async function logout() {
    setLoggingOut(true);
    try {
      await fetch("/api/auth/logout", { method: "POST" });
      router.push("/login");
      router.refresh();
    } finally {
      setLoggingOut(false);
    }
  }

  const initials = user
    ? user.fullName
        .split(" ")
        .slice(0, 2)
        .map((n) => n[0])
        .join("")
        .toUpperCase()
    : "AI";

  return (
    <div ref={ref} className="relative">
      <button
        type="button"
        onClick={() => setOpen((v) => !v)}
        className="flex w-full items-center gap-2 rounded-xl border border-white/[0.06] bg-white/[0.045] px-3 py-2 text-left transition hover:bg-white/[0.08]"
      >
        {/* Avatar */}
        <span className="flex h-7 w-7 shrink-0 items-center justify-center rounded-full bg-gradient-to-br from-[#43e2ce] to-[#117e9e] text-[10px] font-bold text-white">
          {initials}
        </span>
        <div className="min-w-0 flex-1 leading-tight">
          <p className="truncate text-xs font-medium text-white">
            {user?.fullName ?? "Creative studio"}
          </p>
          <p className="truncate text-[10px] text-slate-400">
            {user?.email
              ? user.email
              : user?.role === "admin"
                ? "Administrator"
                : user?.role === "bulk"
                  ? "Bulk Catalog"
                  : "AI workspace"}
          </p>
        </div>
        <ChevronDown
          className={cn(
            "h-3.5 w-3.5 shrink-0 text-slate-400 transition-transform",
            open && "rotate-180",
          )}
        />
      </button>

      {/* Dropdown */}
      {open && (
        <div className="absolute bottom-full left-0 right-0 mb-1.5 overflow-hidden rounded-xl border border-white/10 bg-[#0d2235] shadow-2xl ring-1 ring-black/20">
          {/* User info header */}
          <div className="border-b border-white/10 px-3.5 py-3">
            <div className="flex items-center gap-2.5">
              <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-gradient-to-br from-[#43e2ce] to-[#117e9e] text-sm font-bold text-white">
                {initials}
              </span>
              <div className="min-w-0">
                <p className="truncate text-[13px] font-semibold text-white">{user?.fullName ?? "Studio User"}</p>
                <p className="truncate text-[11px] text-slate-400">{user?.email ?? ""}</p>
              </div>
            </div>
            {user?.role === "admin" && (
              <span className="mt-2 inline-flex items-center gap-1 rounded-full bg-[#2ac9b8]/15 px-2 py-0.5 text-[10px] font-semibold uppercase tracking-wider text-[#5be0d2]">
                <ShieldCheck className="h-3 w-3" /> Admin
              </span>
            )}
            {user?.role === "bulk" && (
              <span className="mt-2 inline-flex items-center gap-1 rounded-full bg-[#2ac9b8]/15 px-2 py-0.5 text-[10px] font-semibold uppercase tracking-wider text-[#5be0d2]">
                <Layers className="h-3 w-3" /> Bulk Catalog
              </span>
            )}
          </div>

          {/* Menu items */}
          {user?.role !== "bulk" && (
            <div className="py-1">
              <MenuItem icon={User} label="My Profile" href="/settings?tab=profile" onClick={() => setOpen(false)} />
              <MenuItem icon={KeyRound} label="Change Password" href="/settings?tab=password" onClick={() => setOpen(false)} />
              {user?.role === "admin" && (
                <MenuItem icon={ShieldCheck} label="User Management" href="/admin/users" onClick={() => setOpen(false)} />
              )}
              <MenuItem icon={Settings} label="Settings" href="/settings" onClick={() => setOpen(false)} />
            </div>
          )}

          <div className="border-t border-white/10 p-1">
            <button
              type="button"
              onClick={logout}
              disabled={loggingOut}
              className="flex w-full items-center gap-2.5 rounded-lg px-3 py-2 text-xs text-red-400 transition hover:bg-red-500/10 disabled:opacity-50"
            >
              <LogOut className="h-3.5 w-3.5" />
              {loggingOut ? "Signing out…" : "Sign out"}
            </button>
          </div>
        </div>
      )}
    </div>
  );
}

function MenuItem({
  icon: Icon,
  label,
  href,
  onClick,
}: {
  icon: React.ComponentType<{ className?: string }>;
  label: string;
  href: string;
  onClick?: () => void;
}) {
  return (
    <Link
      href={href}
      onClick={onClick}
      className="flex items-center gap-2.5 px-3.5 py-2 text-xs text-slate-300 transition hover:bg-white/[0.07] hover:text-white"
    >
      <Icon className="h-3.5 w-3.5 text-slate-400" />
      {label}
    </Link>
  );
}
