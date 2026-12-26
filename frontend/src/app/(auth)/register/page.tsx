"use client";

import { zodResolver } from "@hookform/resolvers/zod";
import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { Suspense, useEffect, useState } from "react";
import { useForm } from "react-hook-form";
import { z } from "zod";

import { Turnstile } from "@/components/auth/turnstile";
import { Logo } from "@/components/logo";
import { Button } from "@/components/ui/button";
import { ErrorState, Notice } from "@/components/ui/feedback";
import { Field, Input } from "@/components/ui/form";
import { api, errorMessage } from "@/lib/api";
import { registerSchema } from "@/lib/schemas";
import { hardNavigate } from "@/lib/utils";

type Values = z.infer<typeof registerSchema>;
type AuthOptions = { email_sign_in: boolean; signup_verification: boolean; turnstile_site_key: string | null };
type RegisterResult = { status?: "verification_required"; email?: string };

const codeSchema = z.object({ code: z.string().trim().regex(/^\d{6}$/, "Enter the 6-digit code from the email") });
const RESEND_AFTER_S = 30;

/** Step 2: the 6-digit code emailed at sign-up. The account is created only when it is entered. */
function VerifyStep({ email, startWithCooldown, onBack }: { email: string; startWithCooldown: boolean; onBack: () => void }) {
  const [error, setError] = useState<string | null>(null);
  const [info, setInfo] = useState<string | null>(null);
  const [wait, setWait] = useState(startWithCooldown ? RESEND_AFTER_S : 0);
  const { register, handleSubmit, formState, reset } = useForm<{ code: string }>({ resolver: zodResolver(codeSchema) });

  useEffect(() => {
    if (wait <= 0) return;
    const id = setTimeout(() => setWait((w) => w - 1), 1000);
    return () => clearTimeout(id);
  }, [wait]);

  const verify = async ({ code }: { code: string }) => {
    setError(null);
    try {
      await api.post("/auth/register/verify", { email, code: code.trim() });
      hardNavigate("/dashboard");
    } catch (e) {
      setError(errorMessage(e));
    }
  };

  const resend = async () => {
    setError(null);
    try {
      await api.post("/auth/register/resend", { email });
      setInfo("A new code is on its way. Only the latest code works.");
      setWait(RESEND_AFTER_S);
      reset({ code: "" });
    } catch (e) {
      setError(errorMessage(e));
    }
  };

  return (
    <form onSubmit={handleSubmit(verify)} className="space-y-4" noValidate>
      <Notice>
        We sent a 6-digit code to <span className="font-medium text-fg">{email}</span>. It expires in 10 minutes. Check spam if it doesn&apos;t arrive. Your account is created when you
        enter it.
      </Notice>
      {info && !error && <Notice>{info}</Notice>}
      {error && <ErrorState error={new Error(error)} />}
      <Field label="Verification code" htmlFor="signup-code" error={formState.errors.code?.message}>
        <Input
          id="signup-code"
          inputMode="numeric"
          autoComplete="one-time-code"
          maxLength={6}
          autoFocus
          placeholder="000000"
          className="text-center font-mono text-lg tracking-[0.5em]"
          aria-invalid={!!formState.errors.code}
          {...register("code")}
        />
      </Field>
      <Button type="submit" variant="primary" className="h-11 w-full justify-center text-sm sm:h-11" loading={formState.isSubmitting}>
        Verify and create account
      </Button>
      <div className="flex items-center justify-between gap-3 text-[13px]">
        <button type="button" className="text-fg-muted hover:text-fg" onClick={onBack}>
          Use a different email
        </button>
        <button type="button" className="font-medium text-accent enabled:hover:underline disabled:text-fg-subtle" disabled={wait > 0} onClick={resend}>
          {wait > 0 ? `Send again in ${wait}s` : "Send a new code"}
        </button>
      </div>
    </form>
  );
}

function SignUp() {
  const params = useSearchParams();
  const verifyParam = params.get("verify");
  const [error, setError] = useState<string | null>(null);
  const [options, setOptions] = useState<AuthOptions | null>(null);
  const [token, setToken] = useState<string | null>(null);
  const [pending, setPending] = useState<{ email: string; justSent: boolean } | null>(
    verifyParam && verifyParam.includes("@") ? { email: verifyParam, justSent: false } : null,
  );
  const [resetSignal, setResetSignal] = useState(0);
  const { register, handleSubmit, formState } = useForm<Values>({ resolver: zodResolver(registerSchema) });
  const e = formState.errors;
  const siteKey = options?.turnstile_site_key ?? null;

  useEffect(() => {
    let alive = true;
    api
      .get<AuthOptions>("/auth/options")
      .then((o) => alive && setOptions(o))
      .catch(() => alive && setOptions({ email_sign_in: false, signup_verification: false, turnstile_site_key: null }));
    return () => {
      alive = false;
    };
  }, []);

  const onSubmit = async (values: Values) => {
    setError(null);
    if (siteKey && !token) {
      setError("Wait for the security check below to finish, then try again.");
      return;
    }
    try {
      const result = await api.post<RegisterResult>("/auth/register", { ...values, turnstile_token: token ?? undefined });
      if (result?.status === "verification_required") {
        setPending({ email: result.email ?? values.email.toLowerCase(), justSent: true });
        return;
      }
      hardNavigate("/dashboard");
    } catch (err) {
      setError(errorMessage(err));
      // Tokens work once: clear it and get a fresh one for the next try.
      setToken(null);
      setResetSignal((n) => n + 1);
    }
  };

  if (pending) {
    return <VerifyStep email={pending.email} startWithCooldown={pending.justSent} onBack={() => setPending(null)} />;
  }

  return (
    <form onSubmit={handleSubmit(onSubmit)} className="space-y-4" noValidate>
      {error && <ErrorState error={new Error(error)} />}
      <Field label="Your name" htmlFor="full_name" error={e.full_name?.message}>
        <Input id="full_name" autoComplete="name" autoFocus aria-invalid={!!e.full_name} {...register("full_name")} />
      </Field>
      <Field label="Work email" htmlFor="email" error={e.email?.message} hint={options?.signup_verification ? "We'll email you a code to confirm it." : undefined}>
        <Input id="email" type="email" autoComplete="email" aria-invalid={!!e.email} {...register("email")} />
      </Field>
      <Field label="Password" htmlFor="password" error={e.password?.message} hint="At least 10 characters with upper and lower case letters and a digit.">
        <Input id="password" type="password" autoComplete="new-password" aria-invalid={!!e.password} {...register("password")} />
      </Field>
      <Field label="Organization name" htmlFor="organization_name" error={e.organization_name?.message} hint="You become its owner. You can invite teammates later.">
        <Input id="organization_name" autoComplete="organization" aria-invalid={!!e.organization_name} {...register("organization_name")} />
      </Field>
      {siteKey && <Turnstile siteKey={siteKey} onToken={setToken} resetSignal={resetSignal} />}
      <Button type="submit" variant="primary" className="h-11 w-full justify-center text-sm sm:h-11" loading={formState.isSubmitting}>
        {options?.signup_verification ? "Continue" : "Create account"}
      </Button>
    </form>
  );
}

export default function RegisterPage() {
  return (
    <div className="space-y-7">
      <div className="space-y-2 text-center">
        <Link href="/" className="mx-auto mb-5 hidden w-fit items-center gap-2.5 sm:flex">
          <Logo className="h-7 w-7" />
          <span className="text-xl font-semibold tracking-[-0.02em]">NexusAI</span>
        </Link>
        <h1 className="text-2xl font-semibold tracking-[-0.02em] sm:text-[28px]">Create your workspace</h1>
        <p className="text-sm text-fg-muted">
          Already have an account?{" "}
          <Link href="/login" className="font-medium text-accent hover:underline">
            Sign in
          </Link>
        </p>
      </div>
      <Suspense>
        <SignUp />
      </Suspense>
    </div>
  );
}
