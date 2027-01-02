"use client";

import { useEffect, useState } from "react";
import {
  CheckCircle2,
  Loader2,
  Pencil,
  Plus,
  Search,
  ShieldCheck,
  Trash2,
  UserCheck,
  UserX,
  X,
} from "lucide-react";
import { PageHeader } from "@/components/page-header";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Dialog } from "@/components/ui/dialog";
import { Field, Input, Label, Select } from "@/components/ui/input";
import { Spinner } from "@/components/ui/spinner";
import { formatDateTime } from "@/lib/utils";

type SafeUser = {
  id: string;
  fullName: string;
  email: string;
  username: string;
  role: "admin" | "user" | "bulk";
  status: "active" | "inactive";
  mustChangePassword: boolean;
  createdAt: string;
  updatedAt: string;
  lastLoginAt?: string;
};

type UserFormData = {
  fullName: string;
  email: string;
  username: string;
  password: string;
  role: "admin" | "user" | "bulk";
  status: "active" | "inactive";
  mustChangePassword: boolean;
};

const EMPTY_FORM: UserFormData = {
  fullName: "",
  email: "",
  username: "",
  password: "",
  role: "user",
  status: "active",
  mustChangePassword: true,
};

export function AdminUsersClient() {
  const [users, setUsers] = useState<SafeUser[]>([]);
  const [loading, setLoading] = useState(true);
  const [query, setQuery] = useState("");
  const [roleFilter, setRoleFilter] = useState("");
  const [statusFilter, setStatusFilter] = useState("");

  const [dialogMode, setDialogMode] = useState<"create" | "edit" | null>(null);
  const [editTarget, setEditTarget] = useState<SafeUser | null>(null);
  const [form, setForm] = useState<UserFormData>(EMPTY_FORM);
  const [formError, setFormError] = useState("");
  const [formSaving, setFormSaving] = useState(false);

  const [deleteTarget, setDeleteTarget] = useState<SafeUser | null>(null);
  const [deleting, setDeleting] = useState(false);

  const [toast, setToast] = useState("");

  async function load() {
    setLoading(true);
    try {
      const r = await fetch("/api/admin/users");
      const data = (await r.json()) as { users?: SafeUser[]; error?: string };
      if (r.ok && data.users) setUsers(data.users);
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    let cancelled = false;
    void (async () => {
      try {
        const r = await fetch("/api/admin/users");
        const data = (await r.json()) as { users?: SafeUser[]; error?: string };
        if (cancelled) return;
        if (r.ok && data.users) setUsers(data.users);
      } finally {
        if (!cancelled) setLoading(false);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, []);

  function showToast(msg: string) {
    setToast(msg);
    setTimeout(() => setToast(""), 3500);
  }

  function openCreate() {
    setForm(EMPTY_FORM);
    setFormError("");
    setEditTarget(null);
    setDialogMode("create");
  }

  function openEdit(user: SafeUser) {
    setForm({
      fullName: user.fullName,
      email: user.email,
      username: user.username,
      password: "",
      role: user.role,
      status: user.status,
      mustChangePassword: user.mustChangePassword,
    });
    setFormError("");
    setEditTarget(user);
    setDialogMode("edit");
  }

  async function saveUser() {
    setFormSaving(true);
    setFormError("");
    try {
      const isCreate = dialogMode === "create";
      const url = isCreate ? "/api/admin/users" : `/api/admin/users/${editTarget!.id}`;
      const method = isCreate ? "POST" : "PATCH";
      const body: Record<string, unknown> = {
        fullName: form.fullName,
        email: form.email,
        username: form.username,
        role: form.role,
        status: form.status,
        mustChangePassword: form.mustChangePassword,
      };
      if (isCreate || form.password) body.password = form.password;
      if (!isCreate && form.password) body.newPassword = form.password;

      const r = await fetch(url, {
        method,
        headers: { "content-type": "application/json" },
        body: JSON.stringify(body),
      });
      const data = (await r.json()) as { user?: SafeUser; error?: string };
      if (!r.ok) {
        setFormError(data.error ?? "Save failed.");
        return;
      }
      setDialogMode(null);
      await load();
      showToast(isCreate ? "User created successfully." : "User updated.");
    } catch {
      setFormError("The server could not be reached.");
    } finally {
      setFormSaving(false);
    }
  }

  async function confirmDelete() {
    if (!deleteTarget) return;
    setDeleting(true);
    try {
      const r = await fetch(`/api/admin/users/${deleteTarget.id}`, { method: "DELETE" });
      const data = (await r.json()) as { ok?: boolean; error?: string };
      if (!r.ok) {
        showToast(data.error ?? "Delete failed.");
        return;
      }
      setDeleteTarget(null);
      await load();
      showToast("User deleted.");
    } finally {
      setDeleting(false);
    }
  }

  async function toggleStatus(user: SafeUser) {
    const newStatus = user.status === "active" ? "inactive" : "active";
    const r = await fetch(`/api/admin/users/${user.id}`, {
      method: "PATCH",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ status: newStatus }),
    });
    if (r.ok) {
      await load();
      showToast(`User ${newStatus === "active" ? "activated" : "deactivated"}.`);
    }
  }

  const filtered = users.filter((u) => {
    const q = query.toLowerCase();
    if (q && !u.fullName.toLowerCase().includes(q) && !u.email.toLowerCase().includes(q) && !u.username.toLowerCase().includes(q)) return false;
    if (roleFilter && u.role !== roleFilter) return false;
    if (statusFilter && u.status !== statusFilter) return false;
    return true;
  });

  return (
    <div className="mx-auto max-w-6xl space-y-6">
      <PageHeader
        title="User Management"
        description="Manage user accounts, roles and access permissions."
        actions={
          <Button onClick={openCreate} className="gap-2">
            <Plus className="h-4 w-4" />
            Add user
          </Button>
        }
      />

      {/* Filters */}
      <Card className="flex flex-wrap items-center gap-3 p-4">
        <div className="relative min-w-[200px] flex-1">
          <Search className="absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-[var(--muted-2)]" />
          <Input
            className="pl-9"
            placeholder="Search by name, email, username…"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
          />
        </div>
        <Select
          value={roleFilter}
          onChange={(e) => setRoleFilter(e.target.value)}
          className="w-36"
        >
          <option value="">All roles</option>
          <option value="admin">Admin</option>
          <option value="user">User</option>
          <option value="bulk">Bulk Catalog</option>
        </Select>
        <Select
          value={statusFilter}
          onChange={(e) => setStatusFilter(e.target.value)}
          className="w-36"
        >
          <option value="">All statuses</option>
          <option value="active">Active</option>
          <option value="inactive">Inactive</option>
        </Select>
      </Card>

      {/* Table */}
      <Card className="overflow-hidden">
        {loading ? (
          <div className="flex items-center justify-center py-20">
            <Loader2 className="h-6 w-6 animate-spin text-[var(--muted)]" />
          </div>
        ) : filtered.length === 0 ? (
          <div className="py-16 text-center text-sm text-[var(--muted)]">
            {users.length === 0 ? "No users yet. Create the first user." : "No users match the current filters."}
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead>
                <tr className="border-b border-[var(--border)] bg-[var(--surface-2)]">
                  {["Name", "Email", "Role", "Status", "Created", "Last login", "Actions"].map((h) => (
                    <th key={h} className="px-4 py-3 text-left text-[10px] font-semibold uppercase tracking-[0.14em] text-[var(--muted)]">
                      {h}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {filtered.map((user) => (
                  <tr key={user.id} className="border-b border-[var(--border)] last:border-b-0 hover:bg-[var(--surface-2)] transition-colors">
                    <td className="px-4 py-3">
                      <div className="flex items-center gap-2.5">
                        <span className="flex h-7 w-7 shrink-0 items-center justify-center rounded-full bg-gradient-to-br from-[#43e2ce] to-[#117e9e] text-[10px] font-bold text-white">
                          {user.fullName.split(" ").slice(0, 2).map((n) => n[0]).join("").toUpperCase()}
                        </span>
                        <div>
                          <p className="font-medium text-[var(--ink)]">{user.fullName}</p>
                          <p className="text-[11px] text-[var(--muted-2)]">@{user.username}</p>
                        </div>
                      </div>
                    </td>
                    <td className="px-4 py-3 text-[var(--muted)]">{user.email}</td>
                    <td className="px-4 py-3">
                      <Badge variant={user.role === "admin" ? "accent" : "default"}>
                        {user.role === "admin" ? <ShieldCheck className="h-3 w-3" /> : null}
                        {user.role}
                      </Badge>
                    </td>
                    <td className="px-4 py-3">
                      <Badge variant={user.status === "active" ? "success" : "danger"}>
                        {user.status}
                      </Badge>
                    </td>
                    <td className="px-4 py-3 text-xs text-[var(--muted)]">
                      {formatDateTime(user.createdAt)}
                    </td>
                    <td className="px-4 py-3 text-xs text-[var(--muted)]">
                      {user.lastLoginAt ? formatDateTime(user.lastLoginAt) : "Never"}
                    </td>
                    <td className="px-4 py-3">
                      <div className="flex items-center gap-1.5">
                        <Button size="sm" variant="ghost" onClick={() => openEdit(user)} className="h-7 w-7 p-0">
                          <Pencil className="h-3.5 w-3.5" />
                        </Button>
                        <Button
                          size="sm"
                          variant="ghost"
                          onClick={() => toggleStatus(user)}
                          className="h-7 w-7 p-0"
                          title={user.status === "active" ? "Deactivate" : "Activate"}
                        >
                          {user.status === "active" ? <UserX className="h-3.5 w-3.5 text-[var(--danger)]" /> : <UserCheck className="h-3.5 w-3.5 text-emerald-500" />}
                        </Button>
                        <Button
                          size="sm"
                          variant="ghost"
                          onClick={() => setDeleteTarget(user)}
                          className="h-7 w-7 p-0"
                        >
                          <Trash2 className="h-3.5 w-3.5 text-[var(--danger)]" />
                        </Button>
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Card>

      {/* Create / Edit dialog */}
      <Dialog
        open={dialogMode !== null}
        onClose={() => setDialogMode(null)}
        title={dialogMode === "create" ? "Add user" : "Edit user"}
        description={dialogMode === "create" ? "Create a new user account." : `Editing ${editTarget?.fullName ?? ""}`}
        size="md"
        footer={
          <>
            <Button variant="ghost" size="sm" onClick={() => setDialogMode(null)}>
              Cancel
            </Button>
            <Button size="sm" onClick={saveUser} disabled={formSaving}>
              {formSaving ? <Spinner /> : null}
              {dialogMode === "create" ? "Create user" : "Save changes"}
            </Button>
          </>
        }
      >
        <div className="grid gap-4 sm:grid-cols-2">
          <Field label="Full name" className="sm:col-span-2">
            <Input value={form.fullName} onChange={(e) => setForm((f) => ({ ...f, fullName: e.target.value }))} placeholder="Jane Smith" />
          </Field>
          <Field label="Email">
            <Input type="email" value={form.email} onChange={(e) => setForm((f) => ({ ...f, email: e.target.value }))} placeholder="jane@example.com" />
          </Field>
          <Field label="Username">
            <Input value={form.username} onChange={(e) => setForm((f) => ({ ...f, username: e.target.value }))} placeholder="janesmith" />
          </Field>
          <Field label={dialogMode === "edit" ? "New password (leave blank to keep)" : "Password"}>
            <Input
              type="password"
              value={form.password}
              onChange={(e) => setForm((f) => ({ ...f, password: e.target.value }))}
              placeholder={dialogMode === "edit" ? "Leave blank to keep current" : "Min 8 characters"}
              minLength={dialogMode === "create" ? 8 : 0}
            />
          </Field>
          <Field label="Role">
            <Select value={form.role} onChange={(e) => setForm((f) => ({ ...f, role: e.target.value as "admin" | "user" | "bulk" }))}>
              <option value="user">User</option>
              <option value="admin">Admin</option>
              <option value="bulk">Bulk Catalog</option>
            </Select>
          </Field>
          <Field label="Status">
            <Select value={form.status} onChange={(e) => setForm((f) => ({ ...f, status: e.target.value as "active" | "inactive" }))}>
              <option value="active">Active</option>
              <option value="inactive">Inactive</option>
            </Select>
          </Field>
          <label className="flex cursor-pointer items-center gap-2.5 sm:col-span-2">
            <input
              type="checkbox"
              checked={form.mustChangePassword}
              onChange={(e) => setForm((f) => ({ ...f, mustChangePassword: e.target.checked }))}
              className="h-4 w-4 rounded border-[var(--border-strong)] accent-[var(--accent)]"
            />
            <span className="text-xs text-[var(--muted)]">Require password change on next login</span>
          </label>
        </div>
        {formError && (
          <p className="mt-3 rounded-xl bg-[var(--danger)]/10 px-3 py-2 text-xs text-[var(--danger)]">
            {formError}
          </p>
        )}
      </Dialog>

      {/* Delete confirmation */}
      <Dialog
        open={deleteTarget !== null}
        onClose={() => setDeleteTarget(null)}
        title="Delete user"
        description={`Are you sure you want to permanently delete ${deleteTarget?.fullName ?? "this user"}? This action cannot be undone.`}
        size="sm"
        footer={
          <>
            <Button variant="ghost" size="sm" onClick={() => setDeleteTarget(null)}>
              Cancel
            </Button>
            <Button variant="destructive" size="sm" onClick={confirmDelete} disabled={deleting}>
              {deleting ? <Spinner /> : null}
              Delete user
            </Button>
          </>
        }
      >
        <p className="text-sm text-[var(--muted)]">
          This will permanently delete <strong className="text-[var(--ink)]">{deleteTarget?.email}</strong> and cannot be undone.
        </p>
      </Dialog>

      {/* Toast */}
      {toast && (
        <div className="fixed bottom-6 right-6 z-50 flex items-center gap-2 rounded-xl bg-[var(--ink)] px-4 py-3 text-sm text-[var(--canvas)] shadow-xl">
          <CheckCircle2 className="h-4 w-4 text-emerald-400" />
          {toast}
        </div>
      )}
    </div>
  );
}
