"use client";

import { useState } from "react";

import { useSession } from "@/components/session";
import { Button } from "@/components/ui/button";
import { Field, Input } from "@/components/ui/form";
import { KeyValue, Panel } from "@/components/ui/page";
import { useToast } from "@/components/ui/toast";
import { api, errorMessage } from "@/lib/api";
import type { User } from "@/lib/types";
import { formatDateTime } from "@/lib/utils";

export default function ProfilePage() {
  const { session, setSession } = useSession();
  const { notify } = useToast();
  const [name, setName] = useState(session.user.full_name);
  const [current, setCurrent] = useState("");
  const [next, setNext] = useState("");
  const [busy, setBusy] = useState<"name" | "pw" | null>(null);
  const [pwError, setPwError] = useState<string | null>(null);

  async function saveName() {
    setBusy("name");
    try {
      const user = await api.patch<User>("/users/me", { full_name: name });
      setSession({ ...session, user });
      notify("Profile updated");
    } catch (e) {
      notify(errorMessage(e), "error");
    } finally {
      setBusy(null);
    }
  }

  async function changePassword() {
    setPwError(null);
    if (next.length < 10 || !/[a-z]/.test(next) || !/[A-Z]/.test(next) || !/\d/.test(next)) {
      setPwError("Use at least 10 characters with upper and lower case letters and a digit");
      return;
    }
    setBusy("pw");
    try {
      await api.post("/users/me/password", { current_password: current, new_password: next });
      setCurrent("");
      setNext("");
      notify("Password changed");
    } catch (e) {
      setPwError(errorMessage(e));
    } finally {
      setBusy(null);
    }
  }

  return (
    <>
      <Panel title="Profile" bodyClassName="space-y-4 p-4">
        <KeyValue items={[
          { label: "Email", value: session.user.email },
          { label: "Member since", value: formatDateTime(session.user.created_at) },
          { label: "Last login", value: formatDateTime(session.user.last_login_at) },
          { label: "Organizations", value: session.memberships.map((m) => `${m.organization.name} (${m.role})`).join(", ") },
        ]} />
        <form onSubmit={(e) => { e.preventDefault(); void saveName(); }} className="flex flex-col gap-2 sm:flex-row sm:items-end">
          <Field label="Full name" htmlFor="full-name" className="flex-1"><Input id="full-name" value={name} onChange={(e) => setName(e.target.value)} maxLength={120} /></Field>
          <Button type="submit" loading={busy === "name"} disabled={!name.trim() || name === session.user.full_name}>Save</Button>
        </form>
      </Panel>
      <Panel title="Password" bodyClassName="p-4">
        <form onSubmit={(e) => { e.preventDefault(); void changePassword(); }} className="max-w-sm space-y-3">
          <Field label="Current password" htmlFor="pw-current"><Input id="pw-current" type="password" autoComplete="current-password" value={current} onChange={(e) => setCurrent(e.target.value)} /></Field>
          <Field label="New password" htmlFor="pw-new" error={pwError ?? undefined} hint="At least 10 characters with upper and lower case letters and a digit.">
            <Input id="pw-new" type="password" autoComplete="new-password" value={next} onChange={(e) => setNext(e.target.value)} />
          </Field>
          <Button type="submit" loading={busy === "pw"} disabled={!current || !next}>Change password</Button>
        </form>
      </Panel>
    </>
  );
}
