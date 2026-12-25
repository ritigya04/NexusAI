import type { ReactNode } from "react";

import { cn } from "@/lib/utils";

export function PageHeader({
  title,
  description,
  actions,
  back,
}: {
  title: ReactNode;
  description?: ReactNode;
  actions?: ReactNode;
  back?: ReactNode;
}) {
  return (
    <header className="mb-7 flex flex-col gap-4 sm:flex-row sm:items-end sm:justify-between">
      <div className="min-w-0 space-y-1.5">
        {back}
        <h1 className="truncate text-2xl font-semibold tracking-[-0.02em] text-fg sm:text-[28px]">{title}</h1>
        {description && <p className="max-w-2xl text-sm leading-relaxed text-fg-muted">{description}</p>}
      </div>
      {actions && <div className="flex shrink-0 flex-wrap items-center gap-2">{actions}</div>}
    </header>
  );
}

/** A glass panel. Used for grouped content, not as a decoration around every element. */
export function Panel({
  title,
  actions,
  children,
  className,
  bodyClassName,
  glow,
}: {
  title?: ReactNode;
  actions?: ReactNode;
  children: ReactNode;
  className?: string;
  bodyClassName?: string;
  /** Adds the luminous top-edge highlight; reserve it for the primary panel on a page. */
  glow?: boolean;
}) {
  return (
    <section className={cn("glass min-w-0 rounded-xl", glow && "edge-glow", className)}>
      {(title || actions) && (
        <div className="flex min-h-12 items-center justify-between gap-3 border-b border-line px-5 py-3">
          <h2 className="text-sm font-semibold text-fg">{title}</h2>
          {actions}
        </div>
      )}
      <div className={bodyClassName}>{children}</div>
    </section>
  );
}

export function KeyValue({ items }: { items: { label: string; value: ReactNode }[] }) {
  return (
    <dl className="grid grid-cols-[minmax(110px,auto)_1fr] gap-x-4 gap-y-2 text-[13px]">
      {items.map((i) => (
        <div key={i.label} className="contents">
          <dt className="text-fg-subtle">{i.label}</dt>
          <dd className="min-w-0 break-words text-fg">{i.value}</dd>
        </div>
      ))}
    </dl>
  );
}

export function PageContainer({ children, wide }: { children: ReactNode; wide?: boolean }) {
  return <div className={cn("mx-auto w-full px-4 py-6 sm:px-8 sm:py-10", wide ? "max-w-7xl" : "max-w-6xl")}>{children}</div>;
}
