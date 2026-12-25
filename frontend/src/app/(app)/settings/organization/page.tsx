"use client";

import { useSearchParams } from "next/navigation";
import { Suspense, useState } from "react";

import { useSession } from "@/components/session";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { ConfirmDialog, Dialog } from "@/components/ui/dialog";
import { ErrorState, Notice, Skeleton } from "@/components/ui/feedback";
import { Field, Input, Select } from "@/components/ui/form";
import { Panel } from "@/components/ui/page";
import { useToast } from "@/components/ui/toast";
import { api, errorMessage } from "@/lib/api";
import { useApi } from "@/lib/hooks";
import type { AuditLog, Member, Organization, Page, Role, Session } from "@/lib/types";
import { formatDateTime, hardNavigate } from "@/lib/utils";

const ROLE_HELP: Record<Role, string> = {
  owner: "Everything, including deleting the organization",
  admin: "Manage members and the GitHub connection",
  member: "Upload documents, manage incidents, run and approve investigations",
  viewer: "Read-only access",
};

function Members() {
  const { session, can } = useSession();
  const { notify } = useToast();
  const members = useApi<Member[]>("/organizations/current/members");
  const [open, setOpen] = useState(false);
  const [email, setEmail] = useState("");
  const [role, setRole] = useState<Role>("member");
  const [removing, setRemoving] = useState<Member | null>(null);
  const [busy, setBusy] = useState(false);
  const isAdmin = can("admin");

  async function add() {
    setBusy(true);
    try {
      await api.post("/organizations/current/members", { email, role });
      notify(`Added ${email}`);
      setOpen(false);
      setEmail("");
      void members.reload();
    } catch (e) {
      notify(errorMessage(e), "error");
    } finally {
      setBusy(false);
    }
  }

  async function changeRole(m: Member, newRole: Role) {
    try {
      await api.patch(`/organizations/current/members/${m.user_id}`, { role: newRole });
      notify(`${m.full_name} is now ${newRole}`);
      void members.reload();
    } catch (e) {
      notify(errorMessage(e), "error");
    }
  }

  async function remove() {
    if (!removing) return;
    try {
      await api.delete(`/organizations/current/members/${removing.user_id}`);
      notify(`Removed ${removing.full_name}`);
      setRemoving(null);
      void members.reload();
    } catch (e) {
      notify(errorMessage(e), "error");
    }
  }

  return (
    <Panel title="Members" actions={isAdmin && <Button size="sm" onClick={() => setOpen(true)}>Add member</Button>}>
      {members.error && <div className="p-4"><ErrorState error={members.error} /></div>}
      {!members.data ? <div className="p-4"><Skeleton className="h-6" /></div> : (
        <ul className="divide-y divide-line">
          {members.data.map((m) => (
            <li key={m.user_id} className="flex flex-wrap items-center gap-3 px-4 py-2.5">
              <div className="min-w-0 flex-1">
                <p className="truncate text-[13px] font-medium">{m.full_name}{m.user_id === session.user.id && <span className="ml-2 text-xs text-fg-subtle">you</span>}</p>
                <p className="truncate text-xs text-fg-subtle">{m.email}</p>
              </div>
              {isAdmin && m.user_id !== session.user.id ? (
                <>
                  <Select value={m.role} onChange={(e) => void changeRole(m, e.target.value as Role)} aria-label={`Role for ${m.full_name}`} className="w-28">
                    {(["owner", "admin", "member", "viewer"] as Role[]).filter((r) => r !== "owner" || can("owner")).map((r) => <option key={r} value={r}>{r}</option>)}
                  </Select>
                  <Button size="sm" variant="ghost" onClick={() => setRemoving(m)}>Remove</Button>
                </>
              ) : <Badge>{m.role}</Badge>}
            </li>
          ))}
        </ul>
      )}
      <Dialog open={open} onOpenChange={setOpen} title="Add member" description="The person must already have a NexusAI account. Email invitations are not part of this version."
        footer={<><Button onClick={() => setOpen(false)}>Cancel</Button><Button variant="primary" loading={busy} onClick={() => void add()} disabled={!email.includes("@")}>Add member</Button></>}>
        <div className="space-y-3">
          <Field label="Email" htmlFor="mem-email"><Input id="mem-email" type="email" value={email} onChange={(e) => setEmail(e.target.value)} /></Field>
          <Field label="Role" htmlFor="mem-role" hint={ROLE_HELP[role]}>
            <Select id="mem-role" value={role} onChange={(e) => setRole(e.target.value as Role)}>
              {(["admin", "member", "viewer"] as Role[]).concat(can("owner") ? ["owner"] : []).map((r) => <option key={r} value={r}>{r}</option>)}
            </Select>
          </Field>
        </div>
      </Dialog>
      <ConfirmDialog open={Boolean(removing)} onOpenChange={(o) => !o && setRemoving(null)} title="Remove member" description={`${removing?.full_name} loses access to this organization immediately.`} confirmLabel="Remove member" onConfirm={() => void remove()} />
    </Panel>
  );
}

function AuditLogs() {
  const logs = useApi<Page<AuditLog>>("/organizations/current/audit-logs", { limit: 50 });
  return (
    <Panel title="Audit log">
      {logs.error && <div className="p-4"><ErrorState error={logs.error} /></div>}
      {!logs.data ? <div className="p-4"><Skeleton className="h-6" /></div> : (
        <ul className="max-h-96 divide-y divide-line overflow-y-auto">
          {logs.data.items.map((l) => (
            <li key={l.id} className="flex flex-wrap items-center gap-3 px-4 py-2 text-xs">
              <span className="font-mono text-fg">{l.action}</span>
              {l.target_type && <span className="text-fg-subtle">{l.target_type}</span>}
              {Object.keys(l.details).length > 0 && <span className="max-w-72 truncate font-mono text-fg-subtle">{JSON.stringify(l.details)}</span>}
              <span className="ml-auto text-fg-subtle">{formatDateTime(l.created_at)}{l.ip_address ? `, ${l.ip_address}` : ""}</span>
            </li>
          ))}
        </ul>
      )}
    </Panel>
  );
}

function OrganizationSettings() {
  const { session, can, setSession } = useSession();
  const { notify } = useToast();
  const params = useSearchParams();
  const [name, setName] = useState(session.organization?.name ?? "");
  const [newOrg, setNewOrg] = useState("");
  const [creating, setCreating] = useState(() => Boolean(params.get("create")));
  const [deleting, setDeleting] = useState(false);
  const [busy, setBusy] = useState(false);

  async function rename() {
    setBusy(true);
    try {
      const org = await api.patch<Organization>("/organizations/current", { name });
      setSession({ ...session, organization: org, memberships: session.memberships.map((m) => (m.organization.id === org.id ? { ...m, organization: org } : m)) });
      notify("Organization renamed");
    } catch (e) {
      notify(errorMessage(e), "error");
    } finally {
      setBusy(false);
    }
  }

  async function create() {
    setBusy(true);
    try {
      await api.post<Session>("/organizations", { name: newOrg });
      hardNavigate("/dashboard");
    } catch (e) {
      notify(errorMessage(e), "error");
      setBusy(false);
    }
  }

  async function remove() {
    try {
      await api.delete("/organizations/current");
      hardNavigate("/dashboard");
    } catch (e) {
      notify(errorMessage(e), "error");
    }
  }

  return (
    <>
      <Panel title="Organization" bodyClassName="space-y-4 p-4">
        <form onSubmit={(e) => { e.preventDefault(); void rename(); }} className="flex flex-col gap-2 sm:flex-row sm:items-end">
          <Field label="Name" htmlFor="org-name" className="flex-1"><Input id="org-name" value={name} onChange={(e) => setName(e.target.value)} disabled={!can("admin")} /></Field>
          {can("admin") && <Button type="submit" loading={busy} disabled={name.trim().length < 2 || name === session.organization?.name}>Save</Button>}
        </form>
        <p className="text-xs text-fg-subtle">Every document, conversation, incident and vector belongs to exactly one organization and is never visible to another.</p>
        <Button size="sm" onClick={() => setCreating(true)}>Create another organization</Button>
      </Panel>
      <Members />
      {can("admin") && <AuditLogs />}
      {can("owner") && (
        <Panel title="Delete organization" bodyClassName="flex flex-col gap-3 p-4 sm:flex-row sm:items-center">
          <p className="flex-1 text-[13px] text-fg-muted">Deletes all documents, vectors, conversations, incidents and agent runs of this organization. This cannot be undone.</p>
          <Button variant="danger" onClick={() => setDeleting(true)}>Delete organization</Button>
        </Panel>
      )}
      <Dialog open={creating} onOpenChange={setCreating} title="New organization" description="You become its owner and switch to it."
        footer={<><Button onClick={() => setCreating(false)}>Cancel</Button><Button variant="primary" loading={busy} disabled={newOrg.trim().length < 2} onClick={() => void create()}>Create organization</Button></>}>
        <Field label="Name" htmlFor="new-org"><Input id="new-org" value={newOrg} onChange={(e) => setNewOrg(e.target.value)} autoFocus /></Field>
      </Dialog>
      <ConfirmDialog open={deleting} onOpenChange={setDeleting} title={`Delete ${session.organization?.name}?`} description="All data in this organization is permanently deleted." confirmLabel="Delete permanently" onConfirm={() => void remove()} />
      {!can("admin") && <Notice>Only admins and owners can change organization settings.</Notice>}
    </>
  );
}

export default function OrganizationPage() {
  return <Suspense><OrganizationSettings /></Suspense>;
}
