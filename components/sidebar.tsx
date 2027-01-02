"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { useState } from "react";
import {
  Gauge,
  History,
  Images,
  Layers,
  LayoutDashboard,
  Menu,
  Settings,
  ShieldCheck,
  Sparkles,
  Users,
  Wand2,
  X,
  BookOpen,
} from "lucide-react";
import { cn } from "@/lib/utils";
import type { UserRole } from "@/lib/types";
import { ThemeToggle } from "./theme-toggle";
import { UserMenu } from "./user-menu";

type NavItem = {
  href: string;
  label: string;
  icon: React.ComponentType<{ className?: string }>;
  adminOnly?: boolean;
  bulkOnly?: boolean;
};

const NAV: NavItem[] = [
  { href: "/", label: "Dashboard", icon: LayoutDashboard },
  { href: "/generate", label: "Generate Images", icon: Sparkles },
  { href: "/bulk", label: "Bulk Catalog", icon: Layers, bulkOnly: true },
  { href: "/models", label: "AI Models", icon: Users },
  { href: "/templates", label: "Prompt Templates", icon: BookOpen },
  { href: "/history", label: "Generation History", icon: History },
  { href: "/gallery", label: "My Gallery", icon: Images },
  { href: "/usage", label: "API Usage", icon: Gauge },
  { href: "/settings", label: "Settings", icon: Settings },
  { href: "/admin/users", label: "User Management", icon: ShieldCheck, adminOnly: true },
];

function isActive(pathname: string, href: string) {
  if (href === "/") return pathname === "/";
  return pathname === href || pathname.startsWith(`${href}/`);
}

function NavLinks({ onNavigate, role }: { onNavigate?: () => void; role: UserRole }) {
  const pathname = usePathname();
  const visible = NAV.filter((item) => {
    if (role === "bulk") return item.bulkOnly === true;
    if (item.bulkOnly) return false;
    if (item.adminOnly) return role === "admin";
    return true;
  });
  return (
    <nav className="flex flex-col gap-1">
      {visible.map((item) => {
        const active = isActive(pathname, item.href);
        return (
          <Link
            key={item.href}
            href={item.href}
            onClick={onNavigate}
            className={cn(
              "group flex items-center gap-3 rounded-xl px-3 py-2.5 text-sm transition-all",
              active
                ? "bg-white/10 font-medium text-white shadow-sm ring-1 ring-white/10"
                : "text-slate-300/75 hover:bg-white/[0.07] hover:text-white",
            )}
          >
            <item.icon
              className={cn(
                "h-4 w-4 shrink-0 transition-colors",
                active ? "text-[#54dbce]" : "text-slate-400 group-hover:text-[#54dbce]",
              )}
            />
            <span className="truncate">{item.label}</span>
            {active ? <span className="ml-auto h-1.5 w-1.5 rounded-full bg-[#54dbce] shadow-[0_0_10px_rgba(84,219,206,0.8)]" /> : null}
          </Link>
        );
      })}
    </nav>
  );
}

function Brand({ homeHref = "/" }: { homeHref?: string }) {
  return (
    <Link href={homeHref} aria-label="WeaveVision AI STUDIO home" className="flex min-w-0 items-center gap-3 px-1">
      <span className="relative flex h-10 w-10 shrink-0 items-center justify-center overflow-hidden rounded-xl bg-gradient-to-br from-[#42e1cc] via-[#14aaa9] to-[#157c9d] text-white shadow-[0_8px_24px_rgba(20,170,169,0.28)]">
        <span className="absolute inset-0 studio-grid opacity-50" />
        <span className="relative font-display text-xl leading-none">W</span>
      </span>
      <span className="min-w-0">
        <span className="block truncate text-[17px] font-semibold leading-none tracking-[-0.045em] text-white">
          WeaveVision
        </span>
        <span className="mt-1 block text-[9px] font-semibold uppercase tracking-[0.29em] text-[#68d7cc]">
          AI STUDIO
        </span>
      </span>
    </Link>
  );
}

function SidebarBody({ onNavigate, role }: { onNavigate?: () => void; role: UserRole }) {
  const isBulk = role === "bulk";
  const homeHref = isBulk ? "/bulk" : "/";
  return (
    <div className="flex h-full flex-col">
      <div className="px-4 pb-6 pt-5">
        <Brand homeHref={homeHref} />
      </div>

      {!isBulk && (
        <div className="px-4">
          <Link
            href="/generate"
            onClick={onNavigate}
            className="flex items-center justify-center gap-2 rounded-xl bg-gradient-to-r from-[#18aaa4] to-[#1684a0] px-4 py-2.5 text-sm font-semibold text-white shadow-[0_8px_24px_rgba(20,170,169,0.2)] transition hover:-translate-y-0.5 hover:brightness-110"
          >
            <Wand2 className="h-4 w-4" />
            New generation
          </Link>
        </div>
      )}

      <div className="mt-6 flex-1 overflow-y-auto px-3">
        <p className="px-3 pb-2 text-[9px] font-semibold uppercase tracking-[0.22em] text-slate-400/70">
          {isBulk ? "Bulk Operations" : "Studio"}
        </p>
        <NavLinks onNavigate={onNavigate} role={role} />
      </div>

      <div className="border-t border-white/10 p-3">
        <UserMenu />
        <div className="mt-1.5 flex items-center justify-end px-1">
          <ThemeToggle className="text-slate-300 hover:bg-white/10 hover:text-white" />
        </div>
      </div>
    </div>
  );
}

export function Sidebar({ role }: { role: UserRole }) {
  const [open, setOpen] = useState(false);
  const homeHref = role === "bulk" ? "/bulk" : "/";

  return (
    <>
      <aside className="sticky top-0 hidden h-screen w-[258px] shrink-0 border-r border-white/[0.08] bg-[var(--sidebar)] shadow-[12px_0_44px_rgba(3,14,24,0.08)] lg:block">
        <SidebarBody role={role} />
      </aside>

      <div className="sticky top-0 z-30 flex items-center justify-between border-b border-[var(--border)] bg-[var(--canvas)]/90 px-4 py-3 backdrop-blur-xl lg:hidden">
        <Brand homeHref={homeHref} />
        <div className="flex items-center gap-1">
          <ThemeToggle />
          <button
            type="button"
            aria-label="Open menu"
            onClick={() => setOpen(true)}
            className="flex h-9 w-9 items-center justify-center rounded-full text-[var(--ink)] hover:bg-[var(--surface-2)]"
          >
            <Menu className="h-5 w-5" />
          </button>
        </div>
      </div>

      {open ? (
        <div className="fixed inset-0 z-50 lg:hidden">
          <button
            type="button"
            aria-label="Close menu"
            className="absolute inset-0 bg-black/45 backdrop-blur-sm"
            onClick={() => setOpen(false)}
          />
          <div className="absolute inset-y-0 left-0 w-[min(300px,88vw)] border-r border-white/10 bg-[var(--sidebar)] shadow-2xl">
            <button
              type="button"
              aria-label="Close menu"
              onClick={() => setOpen(false)}
              className="absolute right-3 top-4 flex h-8 w-8 items-center justify-center rounded-full text-[var(--muted)] hover:bg-[var(--surface-2)]"
            >
              <X className="h-4 w-4" />
            </button>
            <SidebarBody role={role} onNavigate={() => setOpen(false)} />
          </div>
        </div>
      ) : null}
    </>
  );
}
