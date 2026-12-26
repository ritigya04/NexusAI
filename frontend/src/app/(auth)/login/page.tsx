"use client";

import { zodResolver } from "@hookform/resolvers/zod";
import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { Suspense, useEffect, useState } from "react";
import { useForm } from "react-hook-form";
import { z } from "zod";

import { Logo } from "@/components/logo";
import { Button } from "@/components/ui/button";
import { ErrorState, Notice } from "@/components/ui/feedback";
import { Field, Input } from "@/components/ui/form";
import { Segmented } from "@/components/ui/segmented";
import { api, ApiError, errorMessage } from "@/lib/api";
import { hardNavigate } from "@/lib/utils";

const schema = z.object({
  email: z.email("Enter a valid email address"),
  password: z.string().min(1, "Enter your password"),
});
type Values = z.infer<typeof schema>;

const emailSchema = z.object({ email: z.email("Enter a valid email address") });
const codeSchema = z.object({ code: z.string().trim().regex(/^\d{6}$/, "Enter the 6-digit code from the email") });

type Mode = "password" | "code";
const RESEND_AFTER_S = 30;

function safeNext(next: string | null): string {
  // Only allow same-site relative paths, never "//evil.com" or absolute URLs (open redirect).
  return next && next.startsWith("/") && !next.startsWith("//") ? next : "/dashboard";
}

function PasswordForm({ emailSignIn }: { emailSignIn: boolean }) {
  const params = useSearchParams();
  const [error, setError] = useState<string | null>(null);
  const [unverified, setUnverified] = useState<string | null>(null);
  const { register, handleSubmit, formState } = useForm<Values>({ resolver: zodResolver(schema) });

  const onSubmit = async (values: Values) => {
    setError(null);
    setUnverified(null);
    try {
      await api.post("/auth/login", values);
      hardNavigate(safeNext(params.get("next")));
    } catch (e) {
      // A sign-up that was started but never confirmed: send them to the code step instead of a dead end.
      if (e instanceof ApiError && e.code === "email_not_verified") setUnverified(values.email);
      setError(errorMessage(e));
    }
  };

  return (
    <form onSubmit={handleSubmit(onSubmit)} className="space-y-4" noValidate>
      {error && <ErrorState error={new Error(error)} />}
      {unverified && (
        <Link
          href={`/register?verify=${encodeURIComponent(unverified)}`}
          className="flex h-11 w-full items-center justify-center rounded-md border border-line bg-surface-glass text-[13px] font-medium text-fg shadow-edge hover:border-line-strong"
        >
          Enter my sign-up code
        </Link>
      )}
      <Field label="Email address" htmlFor="email" error={formState.errors.email?.message}>
        <Input id="email" type="email" autoComplete="email" autoFocus placeholder="you@company.com" aria-invalid={!!formState.errors.email} {...register("email")} />
      </Field>
      <div className="space-y-1.5">
        <Field label="Password" htmlFor="password" error={formState.errors.password?.message}>
          <Input id="password" type="password" autoComplete="current-password" aria-invalid={!!formState.errors.password} {...register("password")} />
        </Field>
        {emailSignIn && (
          <div className="flex justify-end">
            <Link href="/forgot-password" className="text-[13px] font-medium text-accent hover:underline">
              Forgot password?
            </Link>
          </div>
        )}
      </div>
      <Button type="submit" variant="primary" className="h-11 w-full justify-center text-sm sm:h-11" loading={formState.isSubmitting}>
        Sign in
      </Button>
    </form>
  );
}

function CodeForm() {
  const params = useSearchParams();
  const [email, setEmail] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [wait, setWait] = useState(0); // seconds until "Send a new code" is enabled
  const emailForm = useForm<{ email: string }>({ resolver: zodResolver(emailSchema) });
  const codeForm = useForm<{ code: string }>({ resolver: zodResolver(codeSchema) });

  useEffect(() => {
    if (wait <= 0) return;
    const id = setTimeout(() => setWait((w) => w - 1), 1000);
    return () => clearTimeout(id);
  }, [wait]);

  const send = async (address: string) => {
    setError(null);
    try {
      await api.post("/auth/code/request", { email: address });
      setEmail(address);
      setWait(RESEND_AFTER_S);
      codeForm.reset({ code: "" });
    } catch (e) {
      setError(errorMessage(e));
    }
  };

  const verify = async ({ code }: { code: string }) => {
    setError(null);
    try {
      await api.post("/auth/code/verify", { email, code: code.trim() });
      hardNavigate(safeNext(params.get("next")));
    } catch (e) {
      setError(errorMessage(e));
    }
  };

  if (!email) {
    return (
      <form onSubmit={emailForm.handleSubmit(({ email: address }) => send(address))} className="space-y-4" noValidate>
        {error && <ErrorState error={new Error(error)} />}
        <Field label="Email address" htmlFor="code-email" error={emailForm.formState.errors.email?.message} hint="We'll email you a 6-digit code. No password needed.">
          <Input id="code-email" type="email" autoComplete="email" autoFocus placeholder="you@company.com" aria-invalid={!!emailForm.formState.errors.email} {...emailForm.register("email")} />
        </Field>
        <Button type="submit" variant="primary" className="h-11 w-full justify-center text-sm sm:h-11" loading={emailForm.formState.isSubmitting}>
          Email me a code
        </Button>
      </form>
    );
  }

  return (
    <form onSubmit={codeForm.handleSubmit(verify)} className="space-y-4" noValidate>
      <Notice>
        If <span className="font-medium text-fg">{email}</span> has an account, a code is on its way. It expires in 10 minutes. Check spam if it doesn&apos;t arrive.
      </Notice>
      {error && <ErrorState error={new Error(error)} />}
      <Field label="Sign-in code" htmlFor="code" error={codeForm.formState.errors.code?.message}>
        <Input
          id="code"
          inputMode="numeric"
          autoComplete="one-time-code"
          maxLength={6}
          autoFocus
          placeholder="000000"
          className="text-center font-mono text-lg tracking-[0.5em]"
          aria-invalid={!!codeForm.formState.errors.code}
          {...codeForm.register("code")}
        />
      </Field>
      <Button type="submit" variant="primary" className="h-11 w-full justify-center text-sm sm:h-11" loading={codeForm.formState.isSubmitting}>
        Sign in
      </Button>
      <div className="flex items-center justify-between gap-3 text-[13px]">
        <button type="button" className="text-fg-muted hover:text-fg" onClick={() => setEmail(null)}>
          Use a different email
        </button>
        <button type="button" className="font-medium text-accent enabled:hover:underline disabled:text-fg-subtle" disabled={wait > 0} onClick={() => send(email)}>
          {wait > 0 ? `Send again in ${wait}s` : "Send a new code"}
        </button>
      </div>
    </form>
  );
}

function SignIn() {
  const params = useSearchParams();
  const [mode, setMode] = useState<Mode>("password");
  const [emailSignIn, setEmailSignIn] = useState(false);

  useEffect(() => {
    let alive = true;
    api
      .get<{ email_sign_in: boolean }>("/auth/options")
      .then((o) => alive && setEmailSignIn(o.email_sign_in))
      .catch(() => undefined);
    return () => {
      alive = false;
    };
  }, []);

  return (
    <div className="space-y-4">
      {params.get("reset") === "1" && <Notice>Your password was changed and every device was signed out. Sign in with your new password.</Notice>}
      {emailSignIn && (
        <Segmented
          label="Sign-in method"
          value={mode}
          onChange={setMode}
          className="grid w-full grid-cols-2"
          options={[
            { value: "password", label: "Password" },
            { value: "code", label: "Email code" },
          ]}
        />
      )}
      {mode === "code" && emailSignIn ? <CodeForm /> : <PasswordForm emailSignIn={emailSignIn} />}
    </div>
  );
}

export default function LoginPage() {
  return (
    <div className="space-y-7">
      <div className="space-y-2 text-center">
        <Link href="/" className="mx-auto mb-5 hidden w-fit items-center gap-2.5 sm:flex">
          <Logo className="h-7 w-7" />
          <span className="text-xl font-semibold tracking-[-0.02em]">NexusAI</span>
        </Link>
        <h1 className="text-2xl font-semibold tracking-[-0.02em] sm:text-[28px]">Welcome back</h1>
        <p className="text-sm text-fg-muted">Sign in to your NexusAI workspace</p>
      </div>
      <Suspense>
        <SignIn />
      </Suspense>
      <p className="text-center text-sm text-fg-muted">
        Don&apos;t have an account?{" "}
        <Link href="/register" className="font-medium text-accent hover:underline">
          Sign up
        </Link>
      </p>
    </div>
  );
}
