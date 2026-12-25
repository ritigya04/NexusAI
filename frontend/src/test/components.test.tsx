import { fireEvent, render, screen } from "@testing-library/react";

import { Answer } from "@/components/assistant/answer";
import { RunTimeline } from "@/components/agents/run-timeline";
import { ReportView } from "@/components/incidents/report-view";
import { EvidenceChip, StatusBadge } from "@/components/ui/badge";
import { readSse } from "@/lib/api";
import { registerSchema } from "@/lib/schemas";
import type { AgentRun, Report } from "@/lib/types";
import { provenanceOf } from "@/lib/utils";

describe("Answer", () => {
  it("turns valid citation markers into buttons and leaves unknown ones as text", () => {
    const onCite = vi.fn();
    render(<Answer content="Retries back off [S1]. Invented [S9]." validIds={new Set(["S1"])} onCite={onCite} />);
    fireEvent.click(screen.getByRole("button", { name: "Show source S1" }));
    expect(onCite).toHaveBeenCalledWith("S1");
    expect(screen.queryByRole("button", { name: "Show source S9" })).toBeNull();
    expect(screen.getByText(/\[S9\]/)).toBeInTheDocument();
  });

  it("does not render raw HTML from model output", () => {
    const { container } = render(<Answer content={'<img src=x onerror="alert(1)">hello'} validIds={new Set()} onCite={() => {}} />);
    expect(container.querySelector("img")).toBeNull();
  });
});

describe("evidence provenance", () => {
  it("maps evidence id prefixes to sources", () => {
    expect(provenanceOf("K1")).toBe("docs");
    expect(provenanceOf("L3")).toBe("logs");
    expect(provenanceOf("I2")).toBe("incident");
    expect(provenanceOf("G1")).toBe("code");
  });

  it("renders a chip with the provenance color", () => {
    render(<EvidenceChip id="L2" />);
    expect(screen.getByText("L2").className).toContain("text-logs");
  });
});

describe("ReportView", () => {
  const report: Report = {
    summary: "Pool exhaustion",
    mode: "full",
    verified_facts: [{ statement: "Pool timeouts in logs", evidence: ["L1"] }],
    hypotheses: [{ statement: "Pool too small", confidence: "medium", evidence: ["K1"], how_to_verify: "Check metrics" }],
    recommended_actions: [{ action: "Raise pool size", rationale: "Runbook", priority: "now", evidence: ["K1"] }],
    demoted_facts: 1,
    evidence: {
      logs: [{ id: "L1", statement: "214 pool timeouts" }],
      knowledge: [{ id: "K1", title: "Database runbook", page: null, section: "Pool", snippet: "Raise DB_POOL_SIZE", document_id: "d1" }],
      incidents: [],
      github: [],
    },
  };

  it("separates facts, hypotheses and actions and explains demotions", () => {
    render(<ReportView report={report} />);
    expect(screen.getByText("Verified facts")).toBeInTheDocument();
    expect(screen.getByText("Hypotheses")).toBeInTheDocument();
    expect(screen.getByText(/1 claim\(s\) without evidence were moved here/)).toBeInTheDocument();
    expect(screen.getByText("medium confidence")).toBeInTheDocument();
    expect(screen.getByText("Do now")).toBeInTheDocument();
    expect(screen.getByText("Database runbook")).toBeInTheDocument();
  });

  it("warns when the report is evidence-only", () => {
    render(<ReportView report={{ ...report, mode: "evidence_only", hypotheses: [], recommended_actions: [] }} />);
    expect(screen.getByText(/No language model is configured/)).toBeInTheDocument();
  });
});

describe("RunTimeline", () => {
  const base: AgentRun = {
    id: "r1", incident_id: "i1", workflow: "incident_investigation", status: "awaiting_approval", current_step: "await_approval",
    steps: [
      { node: "parse_logs", status: "completed", summary: "3 error lines", duration_ms: 4, at: "" },
      { node: "evaluate", status: "completed", summary: "2 facts", duration_ms: 900, at: "" },
    ],
    proposed_actions: [], result: {}, error: null, created_at: "", started_at: null, finished_at: null,
  };

  it("shows the approval pause", () => {
    render(<RunTimeline run={base} />);
    expect(screen.getByText(/Waiting for a person/)).toBeInTheDocument();
    expect(screen.getByText("3 error lines")).toBeInTheDocument();
  });
});

describe("StatusBadge", () => {
  it("humanizes statuses", () => {
    render(<StatusBadge status="awaiting_approval" />);
    expect(screen.getByText("awaiting approval")).toBeInTheDocument();
  });
});

describe("registerSchema", () => {
  it("mirrors the backend password policy", () => {
    const base = { full_name: "A", email: "a@example.com", organization_name: "Org" };
    expect(registerSchema.safeParse({ ...base, password: "short" }).success).toBe(false);
    expect(registerSchema.safeParse({ ...base, password: "alllowercase123" }).success).toBe(false);
    expect(registerSchema.safeParse({ ...base, password: "GoodPassword42" }).success).toBe(true);
  });
});

describe("readSse", () => {
  it("parses events split across network chunks", async () => {
    const enc = new TextEncoder();
    const chunks = ['event: start\ndata: {"conversation_id":"c1"}\n\nevent: tok', 'en\ndata: {"text":"Hi"}\n\n'];
    const body = new ReadableStream({ start(c) { chunks.forEach((x) => c.enqueue(enc.encode(x))); c.close(); } });
    const events = [];
    for await (const e of readSse(new Response(body))) events.push(e);
    expect(events).toEqual([
      { event: "start", data: { conversation_id: "c1" } },
      { event: "token", data: { text: "Hi" } },
    ]);
  });

  it("ignores keep-alive comments between events", async () => {
    const body = ': keep-alive\n\nevent: token\ndata: {"text":"ok"}\n\n: keep-alive\n\n';
    const events = [];
    for await (const e of readSse(new Response(body))) events.push(e);
    expect(events).toEqual([{ event: "token", data: { text: "ok" } }]);
  });
});
