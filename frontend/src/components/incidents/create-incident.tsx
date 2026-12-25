"use client";

import { zodResolver } from "@hookform/resolvers/zod";
import { useRouter } from "next/navigation";
import { useForm, useWatch } from "react-hook-form";
import { z } from "zod";

import { Button } from "@/components/ui/button";
import { Dialog } from "@/components/ui/dialog";
import { Field, Input, Select, Textarea } from "@/components/ui/form";
import { useToast } from "@/components/ui/toast";
import { api, errorMessage } from "@/lib/api";
import { useApi } from "@/lib/hooks";
import type { IncidentDetail, Repository } from "@/lib/types";

const schema = z.object({
  title: z.string().trim().min(3, "Describe the incident in a few words").max(200),
  description: z.string().max(10000),
  severity: z.enum(["sev1", "sev2", "sev3", "sev4"]),
  service: z.string().max(100),
  environment: z.string().max(50),
  repository_id: z.string(),
  logs: z.string().max(200000, "Logs are limited to 200,000 characters"),
});
type Values = z.infer<typeof schema>;

export function CreateIncidentDialog({ open, onOpenChange }: { open: boolean; onOpenChange: (o: boolean) => void }) {
  const router = useRouter();
  const { notify } = useToast();
  const repos = useApi<Repository[]>(open ? "/github/repositories" : null);
  const { register, handleSubmit, formState, reset, control, setValue } = useForm<Values>({
    resolver: zodResolver(schema),
    defaultValues: { title: "", description: "", severity: "sev3", service: "", environment: "production", repository_id: "", logs: "" },
  });
  const severity = useWatch({ control, name: "severity" });
  const repositoryId = useWatch({ control, name: "repository_id" });
  const e = formState.errors;

  const onSubmit = async (v: Values) => {
    try {
      const inc = await api.post<IncidentDetail>("/incidents", {
        ...v,
        service: v.service || null,
        environment: v.environment || null,
        repository_id: v.repository_id || null,
      });
      notify("Incident created");
      reset();
      onOpenChange(false);
      router.push(`/incidents/${inc.id}`);
    } catch (err) {
      notify(errorMessage(err), "error");
    }
  };

  return (
    <Dialog
      open={open}
      onOpenChange={onOpenChange}
      title="New incident"
      description="Logs are analyzed immediately. Start an investigation from the incident page."
      className="max-w-2xl"
      footer={
        <>
          <Button onClick={() => onOpenChange(false)}>Cancel</Button>
          <Button variant="primary" loading={formState.isSubmitting} onClick={handleSubmit(onSubmit)}>Create incident</Button>
        </>
      }
    >
      <form onSubmit={handleSubmit(onSubmit)} className="space-y-4" noValidate>
        <Field label="Title" htmlFor="inc-title" error={e.title?.message}>
          <Input id="inc-title" placeholder="Checkout returns 503 after deploy" aria-invalid={!!e.title} {...register("title")} />
        </Field>
        <div className="grid gap-4 sm:grid-cols-3">
          <Field label="Severity" htmlFor="inc-sev">
            <Select id="inc-sev" value={severity} onChange={(e) => setValue("severity", e.target.value as Values["severity"], { shouldDirty: true })}>
              <option value="sev1">SEV1, critical outage</option>
              <option value="sev2">SEV2, major impact</option>
              <option value="sev3">SEV3, minor impact</option>
              <option value="sev4">SEV4, low</option>
            </Select>
          </Field>
          <Field label="Service" htmlFor="inc-svc">
            <Input id="inc-svc" placeholder="checkout" {...register("service")} />
          </Field>
          <Field label="Environment" htmlFor="inc-env">
            <Input id="inc-env" {...register("environment")} />
          </Field>
        </div>
        <Field label="What happened" htmlFor="inc-desc">
          <Textarea id="inc-desc" rows={3} placeholder="Symptoms, timeline, recent changes" {...register("description")} />
        </Field>
        <Field label="Logs" htmlFor="inc-logs" error={e.logs?.message} hint="Paste deployment or runtime logs. Errors, exceptions, status codes and stack frames are extracted automatically.">
          <Textarea id="inc-logs" rows={8} className="font-mono text-xs" spellCheck={false} {...register("logs")} />
        </Field>
        <Field label="Related repository" htmlFor="inc-repo" hint={repos.data?.length ? "The investigation agent reads its recent commits." : "Connect GitHub to link a repository."}>
          <Select id="inc-repo" disabled={!repos.data?.length} value={repositoryId ?? ""} onChange={(e) => setValue("repository_id", e.target.value, { shouldDirty: true })}>
            <option value="">None</option>
            {repos.data?.map((r) => <option key={r.id} value={r.id}>{r.full_name}</option>)}
          </Select>
        </Field>
      </form>
    </Dialog>
  );
}
