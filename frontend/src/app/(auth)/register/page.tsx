"use client";

import { zodResolver } from "@hookform/resolvers/zod";
import Link from "next/link";
import { useState } from "react";
import { useForm } from "react-hook-form";
import type { z } from "zod";

import { Logo } from "@/components/logo";
import { Button } from "@/components/ui/button";
import { ErrorState } from "@/components/ui/feedback";
import { Field, Input } from "@/components/ui/form";
import { api, errorMessage } from "@/lib/api";
import { registerSchema } from "@/lib/schemas";
import { hardNavigate } from "@/lib/utils";

type Values = z.infer<typeof registerSchema>;

export default function RegisterPage() {
  const [error, setError] = useState<string | null>(null);
  const { register, handleSubmit, formState } = useForm<Values>({ resolver: zodResolver(registerSchema) });
  const e = formState.errors;

  const onSubmit = async (values: Values) => {
    setError(null);
    try {
      await api.post("/auth/register", values);
      hardNavigate("/dashboard");
    } catch (err) {
      setError(errorMessage(err));
    }
  };

  return (
    <div className="space-y-7">
      <div className="space-y-2 text-center">
        <Link href="/" className="mx-auto mb-5 flex w-fit items-center gap-2.5">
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
      <form onSubmit={handleSubmit(onSubmit)} className="space-y-4" noValidate>
        {error && <ErrorState error={new Error(error)} />}
        <Field label="Your name" htmlFor="full_name" error={e.full_name?.message}>
          <Input id="full_name" autoComplete="name" autoFocus aria-invalid={!!e.full_name} {...register("full_name")} />
        </Field>
        <Field label="Work email" htmlFor="email" error={e.email?.message}>
          <Input id="email" type="email" autoComplete="email" aria-invalid={!!e.email} {...register("email")} />
        </Field>
        <Field label="Password" htmlFor="password" error={e.password?.message} hint="At least 10 characters with upper and lower case letters and a digit.">
          <Input id="password" type="password" autoComplete="new-password" aria-invalid={!!e.password} {...register("password")} />
        </Field>
        <Field label="Organization name" htmlFor="organization_name" error={e.organization_name?.message} hint="You become its owner. You can invite teammates later.">
          <Input id="organization_name" autoComplete="organization" aria-invalid={!!e.organization_name} {...register("organization_name")} />
        </Field>
        <Button type="submit" variant="primary" className="h-11 w-full justify-center text-sm sm:h-11" loading={formState.isSubmitting}>
          Create account
        </Button>
      </form>
    </div>
  );
}
