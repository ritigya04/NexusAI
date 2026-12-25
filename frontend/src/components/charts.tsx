"use client";

import { Bar, BarChart, CartesianGrid, Line, LineChart, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";

const axis = { stroke: "var(--fg-subtle)", fontSize: 11, tickLine: false, axisLine: false } as const;

const compact = new Intl.NumberFormat("en", { notation: "compact", maximumFractionDigits: 2 });
const tick = (v: number) => compact.format(v);

function shortDate(d: string) {
  return new Date(`${d}T00:00:00`).toLocaleDateString(undefined, { month: "short", day: "numeric" });
}

function ChartTooltip({ active, payload, label, unit }: { active?: boolean; payload?: { value: number; name: string }[]; label?: string; unit?: string }) {
  if (!active || !payload?.length) return null;
  return (
    <div className="rounded-md border border-line bg-surface px-2.5 py-1.5 text-xs shadow-lg shadow-black/20">
      <p className="text-fg-subtle">{label ? shortDate(label) : ""}</p>
      {payload.map((p) => (
        <p key={p.name} className="font-medium text-fg tabular-nums">
          {new Intl.NumberFormat().format(p.value)}
          {unit}
        </p>
      ))}
    </div>
  );
}

export function DailyBars({ data, dataKey, unit, color = "var(--accent)", height = 180 }: { data: Record<string, number | string>[]; dataKey: string; unit?: string; color?: string; height?: number }) {
  return (
    <div style={{ height }} role="img" aria-label={`${dataKey} per day`}>
      <ResponsiveContainer width="100%" height="100%">
        <BarChart data={data} margin={{ top: 8, right: 4, bottom: 0, left: 0 }}>
          <CartesianGrid vertical={false} stroke="var(--line)" />
          <XAxis dataKey="date" tickFormatter={shortDate} {...axis} minTickGap={24} />
          <YAxis allowDecimals={false} tickFormatter={tick} {...axis} width={40} />
          <Tooltip cursor={{ fill: "var(--surface-2)" }} content={<ChartTooltip unit={unit} />} />
          <Bar dataKey={dataKey} fill={color} radius={[2, 2, 0, 0]} maxBarSize={18} isAnimationActive={false} />
        </BarChart>
      </ResponsiveContainer>
    </div>
  );
}

export function DailyLine({ data, dataKey, unit, color = "var(--accent)", height = 180 }: { data: Record<string, number | string>[]; dataKey: string; unit?: string; color?: string; height?: number }) {
  return (
    <div style={{ height }} role="img" aria-label={`${dataKey} per day`}>
      <ResponsiveContainer width="100%" height="100%">
        <LineChart data={data} margin={{ top: 8, right: 4, bottom: 0, left: 0 }}>
          <CartesianGrid vertical={false} stroke="var(--line)" />
          <XAxis dataKey="date" tickFormatter={shortDate} {...axis} minTickGap={24} />
          <YAxis tickFormatter={tick} {...axis} width={40} />
          <Tooltip content={<ChartTooltip unit={unit} />} />
          <Line type="linear" dataKey={dataKey} stroke={color} strokeWidth={1.75} dot={false} isAnimationActive={false} />
        </LineChart>
      </ResponsiveContainer>
    </div>
  );
}

/** Horizontal bars comparing a metric across named configurations (used by evaluation). */
export function MetricBars({ rows, max = 1 }: { rows: { label: string; value: number; color?: string }[]; max?: number }) {
  return (
    <div className="space-y-2">
      {rows.map((r) => (
        <div key={r.label} className="grid grid-cols-[110px_1fr_48px] items-center gap-3 text-[13px]">
          <span className="truncate text-fg-muted">{r.label}</span>
          <div className="h-2 rounded-sm bg-surface-2">
            <div className="h-2 rounded-sm" style={{ width: `${Math.min(100, (r.value / max) * 100)}%`, background: r.color ?? "var(--accent)" }} />
          </div>
          <span className="text-right text-fg tabular-nums">{r.value.toFixed(2)}</span>
        </div>
      ))}
    </div>
  );
}

export function StatBand({ items }: { items: { label: string; value: string; hint?: string }[] }) {
  // gap-px over a line-colored background draws hairline dividers at every breakpoint.
  const cols = items.length >= 5 ? "sm:grid-cols-3 lg:grid-cols-5" : items.length === 4 ? "sm:grid-cols-4" : "sm:grid-cols-3";
  return (
    <div className={`grid grid-cols-2 gap-px overflow-hidden rounded-lg border border-line bg-line ${cols}`}>
      {items.map((i) => (
        <div key={i.label} className="space-y-1 bg-surface px-4 py-3.5">
          <p className="text-xs text-fg-muted">{i.label}</p>
          <p className="text-xl font-medium tracking-[-0.01em] text-fg tabular-nums">{i.value}</p>
          {i.hint && <p className="text-[11px] text-fg-subtle">{i.hint}</p>}
        </div>
      ))}
    </div>
  );
}
