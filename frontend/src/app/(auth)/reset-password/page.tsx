"use client";

import { zodResolver } from "@hookform/resolvers/zod";
import Link from "next/link";
import { useState, useSyncExternalStore } from "react";
import { useForm } from "react-hook-form";
import { z } from "zod";

import { Logo } from "@/components/logo";
import { Button } from "@/components/ui/button";
import { ErrorState, Notice } from "@/components/ui/feedback";
import { Field, Input } from "@/components/ui/form";
import { api, errorMessage } from "@/lib/api";
import { passwordRule } from "@/lib/schemas";
import { hardNavigate } from "@/lib/utils";

const schema = z
  .object({ password: passwordRule, confirm: z.string() })
  .refine((v) => v.password === v.confirm, { path: ["confirm"], message: "The passwords don't match" });
type Values = z.infer<typeof schema>;

// The token arrives in the URL fragment (#token=...), which browsers never send to any server.
const noop = () => () => undefined;
const readToken = () => new URLSearchParams(window.location.hash.slice(1)).get("token") ?? "";
const serverToken = () => null;

export default function ResetPasswordPage() {
  const token = useSyncExternalStore(noop, readToken, serverToken);
  const [error, setError] = useState<string | null>(null);
  const { register, handleSubmit, formState } = useForm<Values>({ resolver: zodResolver(schema) });

  const onSubmit = async ({ password }: Values) => {
    setError(null);
    try {
      await api.post("/auth/password/reset", { token, password });
      // The reset signed out every session; clear this browser's old cookie before going to sign in.
      await api.post("/auth/logout").catch(() => undefined);
      history.replaceState(null, "", window.location.pathname);
      hardNavigate("/login?reset=1");
    } catch (e) {
      setError(errorMessage(e));
    }
  };

  return (
    <div className="space-y-7">
      <div className="space-y-2 text-center">
        <Link href="/" className="mx-auto mb-5 hidden w-fit items-center gap-2.5 sm:flex">
          <Logo className="h-7 w-7" />
          <span className="text-xl font-semibold tracking-[-0.02em]">NexusAI</span>
        </Link>
        <h1 className="text-2xl font-semibold tracking-[-0.02em] sm:text-[28px]">Choose a new password</h1>
        <p className="text-sm text-fg-muted">You&apos;ll be signed out on every device and can sign in again with the new password.</p>
      </div>

      {token === null ? null : !token || token.length < 20 ? (
        <div className="space-y-5">
          <Notice tone="warning">This page needs the link from your reset email. Open the link from the email again, or request a new one.</Notice>
          <Link href="/forgot-password" className="flex h-11 w-full items-center justify-center rounded-md bg-accent text-sm font-medium text-accent-fg shadow-[var(--edge),0_6px_20px_-8px_var(--accent)] transition-colors hover:bg-accent-bright">
            Request a new link
          </Link>
        </div>
      ) : (
        <form onSubmit={handleSubmit(onSubmit)} className="space-y-4" noValidate>
          {error && (
            <div className="space-y-2">
              <ErrorState error={new Error(error)} />
              {/expired|invalid/i.test(error) && (
                <Link href="/forgot-password" className="block text-center text-[13px] font-medium text-accent hover:underline">
                  Request a new link
                </Link>
              )}
            </div>
          )}
          <Field label="New password" htmlFor="password" error={formState.errors.password?.message} hint="At least 10 characters with upper and lower case letters and a digit.">
            <Input id="password" type="password" autoComplete="new-password" autoFocus aria-invalid={!!formState.errors.password} {...register("password")} />
          </Field>
          <Field label="Confirm new password" htmlFor="confirm" error={formState.errors.confirm?.message}>
            <Input id="confirm" type="password" autoComplete="new-password" aria-invalid={!!formState.errors.confirm} {...register("confirm")} />
          </Field>
          <Button type="submit" variant="primary" className="h-11 w-full justify-center text-sm sm:h-11" loading={formState.isSubmitting}>
            Change password
          </Button>
        </form>
      )}

      <p className="text-center text-sm text-fg-muted">
        <Link href="/login" className="font-medium text-accent hover:underline">
          Back to sign in
        </Link>
      </p>
    </div>
  );
}
