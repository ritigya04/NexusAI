"use client";

import { zodResolver } from "@hookform/resolvers/zod";
import { MailCheck } from "lucide-react";
import Link from "next/link";
import { useState } from "react";
import { useForm } from "react-hook-form";
import { z } from "zod";

import { Logo } from "@/components/logo";
import { Button } from "@/components/ui/button";
import { ErrorState } from "@/components/ui/feedback";
import { Field, Input } from "@/components/ui/form";
import { api, errorMessage } from "@/lib/api";

const schema = z.object({ email: z.email("Enter a valid email address") });

export default function ForgotPasswordPage() {
  const [sentTo, setSentTo] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const { register, handleSubmit, formState } = useForm<{ email: string }>({ resolver: zodResolver(schema) });

  const onSubmit = async ({ email }: { email: string }) => {
    setError(null);
    try {
      await api.post("/auth/password/forgot", { email });
      setSentTo(email);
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
        <h1 className="text-2xl font-semibold tracking-[-0.02em] sm:text-[28px]">{sentTo ? "Check your email" : "Reset your password"}</h1>
        <p className="text-sm text-fg-muted">{sentTo ? "The link works once and expires in 30 minutes." : "Enter your account's email and we'll send you a reset link."}</p>
      </div>

      {sentTo ? (
        <div className="space-y-5">
          <div className="flex items-start gap-3 rounded-lg border border-line bg-surface-2/70 px-4 py-3 text-[13px] text-fg-muted">
            <MailCheck className="mt-0.5 h-4 w-4 shrink-0 text-accent" aria-hidden />
            <p>
              If <span className="font-medium text-fg">{sentTo}</span> has a NexusAI account, we&apos;ve sent it a link to choose a new password. Check your spam folder if it doesn&apos;t arrive in a
              few minutes.
            </p>
          </div>
          <Button variant="secondary" className="h-11 w-full justify-center text-sm" onClick={() => setSentTo(null)}>
            Use a different email
          </Button>
        </div>
      ) : (
        <form onSubmit={handleSubmit(onSubmit)} className="space-y-4" noValidate>
          {error && <ErrorState error={new Error(error)} />}
          <Field label="Email address" htmlFor="email" error={formState.errors.email?.message}>
            <Input id="email" type="email" autoComplete="email" autoFocus placeholder="you@company.com" aria-invalid={!!formState.errors.email} {...register("email")} />
          </Field>
          <Button type="submit" variant="primary" className="h-11 w-full justify-center text-sm sm:h-11" loading={formState.isSubmitting}>
            Send reset link
          </Button>
        </form>
      )}

      <p className="text-center text-sm text-fg-muted">
        Remembered it?{" "}
        <Link href="/login" className="font-medium text-accent hover:underline">
          Back to sign in
        </Link>
      </p>
    </div>
  );
}
