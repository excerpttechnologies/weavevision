import type { UserRole } from "@/lib/types";
import { Sidebar } from "./sidebar";

export function AppShell({ children, role }: { children: React.ReactNode; role: UserRole }) {
  return (
    <div className="min-h-screen overflow-x-clip lg:flex">
      <Sidebar role={role} />
      <div className="flex min-h-screen min-w-0 flex-1 flex-col">
        <main className="flex-1 px-4 py-6 sm:px-6 lg:px-9 lg:py-9">{children}</main>
        <footer className="flex flex-wrap items-center justify-between gap-2 border-t border-[var(--border)] px-4 py-4 text-[10px] uppercase tracking-[0.16em] text-[var(--muted-2)] sm:px-6 lg:px-8">
          <span>WeaveVision AI STUDIO · Textile &amp; fashion workspace</span>
          <span>AI images need human review before publishing</span>
        </footer>
      </div>
    </div>
  );
}
