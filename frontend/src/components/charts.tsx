"use client";

import { useId, type ReactNode } from "react";
import { Area, AreaChart, Bar, BarChart, CartesianGrid, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";

import { cn } from "@/lib/utils";

const axis = { stroke: "var(--fg-subtle)", fontSize: 11, tickLine: false, axisLine: false } as const;

const compact = new Intl.NumberFormat("en", { notation: "compact", maximumFractionDigits: 2 });
const tick = (v: number) => compact.format(v);

function shortDate(d: string) {
  return new Date(`${d}T00:00:00`).toLocaleDateString(undefined, { month: "short", day: "numeric" });
}

function ChartTooltip({ active, payload, label, unit }: { active?: boolean; payload?: { value: number; name: string }[]; label?: string; unit?: string }) {
  if (!active || !payload?.length) return null;
  return (
    <div className="glass-blur rounded-lg px-3 py-2 text-xs shadow-lg shadow-black/30">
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

export function DailyBars({ data, dataKey, unit, color = "var(--accent)", height = 200 }: { data: Record<string, number | string>[]; dataKey: string; unit?: string; color?: string; height?: number }) {
  const gid = useId().replace(/:/g, "");
  return (
    <div style={{ height }} role="img" aria-label={`${dataKey} per day`}>
      <ResponsiveContainer width="100%" height="100%">
        <BarChart data={data} margin={{ top: 8, right: 4, bottom: 0, left: 0 }}>
          <defs>
            <linearGradient id={`bar-${gid}`} x1="0" y1="0" x2="0" y2="1">
              <stop offset="0%" stopColor={color} stopOpacity={0.95} />
              <stop offset="100%" stopColor={color} stopOpacity={0.25} />
            </linearGradient>
          </defs>
          <CartesianGrid vertical={false} stroke="var(--line)" strokeDasharray="3 4" />
          <XAxis dataKey="date" tickFormatter={shortDate} {...axis} minTickGap={24} />
          <YAxis allowDecimals={false} tickFormatter={tick} {...axis} width={40} />
          <Tooltip cursor={{ fill: "var(--accent-soft)" }} content={<ChartTooltip unit={unit} />} />
          <Bar dataKey={dataKey} fill={`url(#bar-${gid})`} radius={[4, 4, 0, 0]} maxBarSize={18} isAnimationActive={false} />
        </BarChart>
      </ResponsiveContainer>
    </div>
  );
}

/** Daily values as a line with a soft gradient fill underneath. */
export function DailyLine({ data, dataKey, unit, color = "var(--accent)", height = 200, integer = false }: { data: Record<string, number | string>[]; dataKey: string; unit?: string; color?: string; height?: number; integer?: boolean }) {
  const gid = useId().replace(/:/g, "");
  return (
    <div style={{ height }} role="img" aria-label={`${dataKey} per day`}>
      <ResponsiveContainer width="100%" height="100%">
        <AreaChart data={data} margin={{ top: 8, right: 4, bottom: 0, left: 0 }}>
          <defs>
            <linearGradient id={`area-${gid}`} x1="0" y1="0" x2="0" y2="1">
              <stop offset="0%" stopColor={color} stopOpacity={0.35} />
              <stop offset="100%" stopColor={color} stopOpacity={0} />
            </linearGradient>
          </defs>
          <CartesianGrid vertical={false} stroke="var(--line)" strokeDasharray="3 4" />
          <XAxis dataKey="date" tickFormatter={shortDate} {...axis} minTickGap={24} />
          <YAxis tickFormatter={tick} {...axis} width={44} allowDecimals={!integer} />
          <Tooltip cursor={{ stroke: "var(--line-strong)" }} content={<ChartTooltip unit={unit} />} />
          <Area type="monotone" dataKey={dataKey} stroke={color} strokeWidth={2} fill={`url(#area-${gid})`} dot={false}
            activeDot={{ r: 3.5, strokeWidth: 0, fill: color }} isAnimationActive={false} />
        </AreaChart>
      </ResponsiveContainer>
    </div>
  );
}

/** A tiny inline trend line. Plain SVG, so a row of KPI cards costs no chart library work. */
export function Sparkline({ values, color = "var(--accent)", className }: { values: number[]; color?: string; className?: string }) {
  const gid = useId().replace(/:/g, "");
  if (values.length < 2 || values.every((v) => v === 0)) return null;
  const w = 96;
  const h = 32;
  const max = Math.max(...values);
  const min = Math.min(...values);
  const span = max - min || 1;
  const pts = values.map((v, i) => [(i / (values.length - 1)) * w, h - 3 - ((v - min) / span) * (h - 6)] as const);
  const line = pts.map(([x, y], i) => `${i ? "L" : "M"}${x.toFixed(1)},${y.toFixed(1)}`).join(" ");
  return (
    <svg viewBox={`0 0 ${w} ${h}`} className={cn("h-8 w-16 xl:w-20", className)} aria-hidden preserveAspectRatio="none">
      <defs>
        <linearGradient id={`spark-${gid}`} x1="0" y1="0" x2="0" y2="1">
          <stop offset="0%" stopColor={color} stopOpacity={0.3} />
          <stop offset="100%" stopColor={color} stopOpacity={0} />
        </linearGradient>
      </defs>
      <path d={`${line} L${w},${h} L0,${h} Z`} fill={`url(#spark-${gid})`} />
      <path d={line} fill="none" stroke={color} strokeWidth={1.6} strokeLinecap="round" strokeLinejoin="round" vectorEffect="non-scaling-stroke" />
    </svg>
  );
}

/** A semicircle gauge for a 0..1 ratio. */
export function Gauge({ value, color = "var(--accent)" }: { value: number; color?: string }) {
  const v = Math.max(0, Math.min(1, value));
  const r = 18;
  const c = Math.PI * r;
  return (
    <svg viewBox="0 0 44 26" className="h-8 w-14" aria-hidden>
      <path d="M4 22 A18 18 0 0 1 40 22" fill="none" stroke="var(--line-strong)" strokeWidth={4} strokeLinecap="round" />
      <path d="M4 22 A18 18 0 0 1 40 22" fill="none" stroke={color} strokeWidth={4} strokeLinecap="round"
        strokeDasharray={`${c * v} ${c}`} style={{ filter: `drop-shadow(0 0 4px ${color})` }} />
    </svg>
  );
}

/** Horizontal bars comparing a metric across named configurations (used by evaluation). */
export function MetricBars({ rows, max = 1 }: { rows: { label: string; value: number; color?: string }[]; max?: number }) {
  return (
    <div className="space-y-3">
      {rows.map((r) => (
        <div key={r.label} className="grid grid-cols-[minmax(84px,110px)_1fr_44px] items-center gap-3 text-[13px]">
          <span className="truncate text-fg-muted">{r.label}</span>
          <div className="h-2 rounded-full bg-surface-2">
            <div className="h-2 rounded-full" style={{ width: `${Math.min(100, (r.value / max) * 100)}%`, background: r.color ?? "var(--accent)", boxShadow: `0 0 10px -2px ${r.color ?? "var(--accent)"}` }} />
          </div>
          <span className="text-right text-fg tabular-nums">{r.value.toFixed(2)}</span>
        </div>
      ))}
    </div>
  );
}

export type StatItem = { label: string; value: string; hint?: string; visual?: ReactNode };

/** A row of KPI cards. `visual` is an optional sparkline, gauge or pill drawn from real data. */
export function StatBand({ items }: { items: StatItem[] }) {
  const cols = items.length >= 5 ? "sm:grid-cols-2 lg:grid-cols-5" : items.length === 4 ? "sm:grid-cols-2 lg:grid-cols-4" : "sm:grid-cols-3";
  return (
    <div className={`grid grid-cols-1 gap-3 min-[420px]:grid-cols-2 ${cols}`}>
      {items.map((i) => (
        <div key={i.label} className="glass edge-glow min-w-0 rounded-xl px-4 py-4">
          <p className="truncate text-[13px] text-fg-muted">{i.label}</p>
          <div className="mt-1.5 flex items-end justify-between gap-2">
            <p className="text-2xl font-semibold tracking-[-0.02em] whitespace-nowrap text-fg tabular-nums">{i.value}</p>
            {i.visual && <div className="min-w-0 shrink overflow-hidden pb-0.5">{i.visual}</div>}
          </div>
          {i.hint && <p className="mt-1 truncate text-xs text-fg-subtle">{i.hint}</p>}
        </div>
      ))}
    </div>
  );
}
