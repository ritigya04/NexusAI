// TypeScript mirrors of the backend Pydantic schemas (backend/app/schemas). Keep them in sync.

export type Role = "owner" | "admin" | "member" | "viewer";

export interface Page<T> {
  items: T[];
  total: number;
  limit: number;
  offset: number;
}

export interface User {
  id: string;
  email: string;
  full_name: string;
  created_at: string;
  last_login_at: string | null;
}

export interface Organization {
  id: string;
  name: string;
  slug: string;
  created_at: string;
}

export interface Session {
  user: User;
  organization: Organization | null;
  role: Role | null;
  memberships: { organization: Organization; role: Role }[];
  is_owner?: boolean;
}

export type DocumentStatus = "queued" | "processing" | "ready" | "failed";

export interface DocumentItem {
  id: string;
  title: string;
  filename: string;
  content_type: "pdf" | "txt" | "md" | "docx";
  size_bytes: number;
  source_type: "upload" | "github";
  source_ref: string | null;
  status: DocumentStatus;
  error_message: string | null;
  version: number;
  page_count: number | null;
  chunk_count: number;
  token_estimate: number;
  created_at: string;
  processed_at: string | null;
}

export interface DocumentDetail extends DocumentItem {
  checksum_sha256: string;
  metadata: Record<string, unknown>;
  uploaded_by: string | null;
}

export interface Chunk {
  id: string;
  chunk_index: number;
  text: string;
  page: number | null;
  section: string | null;
  token_estimate: number;
}

export interface SearchHit {
  chunk_id: string;
  document_id: string;
  title: string;
  text: string;
  page: number | null;
  section: string | null;
  score: number;
  dense_rank: number | null;
  sparse_rank: number | null;
  rerank_score: number | null;
}

export interface SearchResponse {
  query: string;
  mode: string;
  reranked: boolean;
  hits: SearchHit[];
  timings_ms: Record<string, number>;
  candidates: Record<string, number>;
}

export interface Source {
  id: string;
  chunk_id: string;
  document_id: string;
  title: string;
  page: number | null;
  section: string | null;
  snippet: string;
  score: number;
}

export interface Conversation {
  id: string;
  title: string;
  created_at: string;
  updated_at: string;
}

export interface ChatMessage {
  id: string;
  role: "user" | "assistant";
  content: string;
  citations: Source[];
  retrieval: { sources?: Source[]; rewritten_query?: string; timings_ms?: Record<string, number> } & Record<
    string,
    unknown
  >;
  grounded: boolean;
  latency_ms: number | null;
  status: string;
  created_at: string;
  feedback: number | null;
}

export interface ConversationDetail extends Conversation {
  messages: ChatMessage[];
}

export type Severity = "sev1" | "sev2" | "sev3" | "sev4";
export type IncidentStatus = "open" | "investigating" | "mitigated" | "resolved";

export interface Incident {
  id: string;
  title: string;
  description: string;
  severity: Severity;
  status: IncidentStatus;
  service: string | null;
  environment: string | null;
  category: string | null;
  repository_id: string | null;
  created_at: string;
  updated_at: string;
  resolved_at: string | null;
  has_report: boolean;
}

export interface EvidenceRef {
  statement: string;
  evidence: string[];
}

export interface Report {
  summary?: string;
  mode?: "full" | "evidence_only";
  verified_facts?: EvidenceRef[];
  hypotheses?: (EvidenceRef & { confidence: "low" | "medium" | "high"; how_to_verify: string })[];
  recommended_actions?: { action: string; rationale: string; priority: "now" | "next" | "later"; evidence: string[] }[];
  missing_information?: string[];
  demoted_facts?: number;
  evidence?: {
    logs: { id: string; statement: string }[];
    knowledge: { id: string; title: string; page: number | null; section: string | null; snippet: string; document_id: string }[];
    incidents: { id: string; incident_id: string; title: string; status: string; resolution: string; similarity: number }[];
    github: { id: string; repo: string; sha: string; message: string; date: string | null; html_url: string | null }[];
  };
  actions?: ProposedAction[];
  errors?: string[];
  generated_at?: string;
  agent_run_id?: string;
}

export interface LogAnalysis {
  total_lines?: number;
  error_lines?: number;
  warning_lines?: number;
  exception_types?: string[];
  http_statuses?: Record<string, number>;
  stack_frames?: string[];
  top_errors?: { signature: string; example: string; count: number; level: string }[];
  first_timestamp?: string | null;
  last_timestamp?: string | null;
  category?: string;
}

export interface IncidentDetail extends Incident {
  logs: string;
  log_analysis: LogAnalysis;
  report: Report;
  resolution: string | null;
}

export interface SimilarIncident {
  id: string;
  title: string;
  status: IncidentStatus;
  severity: Severity;
  category: string | null;
  resolution: string | null;
  score: number;
  created_at: string;
}

export interface ProposedAction {
  id: string;
  type: "create_github_issue";
  repo: string;
  title: string;
  body: string;
  status: "proposed" | "executed" | "rejected" | "failed";
  result?: { number: number; html_url: string };
  error?: string;
}

export type AgentStatus = "queued" | "running" | "awaiting_approval" | "completed" | "failed" | "cancelled";

export interface AgentStep {
  node: string;
  status: string;
  summary: string;
  duration_ms: number;
  at: string;
}

export interface ToolExecution {
  id: string;
  agent_run_id: string | null;
  tool_name: string;
  source: string;
  status: string;
  input: Record<string, unknown>;
  output_summary: string | null;
  error: string | null;
  latency_ms: number;
  created_at: string;
}

export interface AgentRun {
  id: string;
  incident_id: string | null;
  workflow: string;
  status: AgentStatus;
  current_step: string | null;
  steps: AgentStep[];
  proposed_actions: ProposedAction[];
  result: { summary?: string; mode?: string; errors?: string[]; counts?: Record<string, number> };
  error: string | null;
  created_at: string;
  started_at: string | null;
  finished_at: string | null;
}

export interface AgentRunDetail extends AgentRun {
  incident_title: string | null;
  tool_executions: ToolExecution[];
}

export interface GithubStatus {
  connected: boolean;
  github_login: string | null;
  token_hint: string | null;
  scopes: string | null;
  connected_at: string | null;
}

export interface RepoSummary {
  full_name: string;
  description: string | null;
  private: boolean;
  language: string | null;
  updated_at: string | null;
  html_url: string | null;
  tracked: boolean;
}

export interface Repository {
  id: string;
  full_name: string;
  default_branch: string;
  description: string | null;
  private: boolean;
  language: string | null;
  html_url: string | null;
  analysis: {
    summary?: string;
    tech_stack?: string[];
    structure?: { path: string; purpose: string }[];
    setup_hints?: string[];
    risks?: string[];
    languages?: Record<string, number>;
  };
  analyzed_at: string | null;
  created_at: string;
}

export interface TreeEntry {
  name: string;
  path: string;
  type: "file" | "dir";
  size: number;
}

export interface Commit {
  sha: string;
  message: string;
  author: string | null;
  date: string | null;
  html_url: string | null;
}

export interface Issue {
  number: number;
  title: string;
  state: string;
  author: string | null;
  labels: string[];
  comments: number;
  created_at: string;
  html_url: string;
  body: string;
}

export interface ConfigMetrics {
  precision_at_k: number;
  recall_at_k: number;
  hit_rate: number;
  mrr: number;
  avg_latency_ms: number;
}

export interface EvalRun {
  id: string;
  name: string;
  status: "running" | "completed" | "failed";
  config: { top_k: number; configurations: string[]; evaluate_generation: boolean };
  summary: {
    k?: number;
    configurations?: Record<string, ConfigMetrics>;
    generation?: { faithfulness: number; answer_relevance: number; citation_correctness: number; scored?: number; attempted?: number };
  };
  item_count: number;
  error: string | null;
  created_at: string;
}

export interface EvalRunDetail extends EvalRun {
  results: {
    question: string;
    configs: Record<string, ConfigMetrics & { precision: number; recall: number; hit: number; retrieved: string[]; latency_ms: number }>;
    generation?: { faithfulness?: number; answer_relevance?: number; citation_correctness?: number; answer?: string; error?: string };
  }[];
}

export interface Metrics {
  window_days: number;
  totals: {
    documents: number;
    chunks: number;
    questions: number;
    grounded_rate: number | null;
    llm_calls: number;
    llm_errors: number;
    prompt_tokens: number;
    completion_tokens: number;
    estimated_cost_usd: number;
    avg_answer_latency_ms: number | null;
    p95_answer_latency_ms: number | null;
    feedback_up: number;
    feedback_down: number;
  };
  documents_by_status: Record<string, number>;
  incidents_by_status: Record<string, number>;
  incidents_by_category: Record<string, number>;
  agent_runs_by_status: Record<string, number>;
  daily: { date: string; questions: number; tokens: number; cost_usd: number; avg_latency_ms: number }[];
  llm_by_purpose: { purpose: string; calls: number; tokens: number; errors: number }[];
  tools: { tool: string; success: number; error: number; avg_latency_ms: number }[];
  latest_evaluation: { id: string; name: string; summary: EvalRun["summary"]; created_at: string } | null;
}

export interface Member {
  user_id: string;
  email: string;
  full_name: string;
  role: Role;
  joined_at: string;
}

export interface ApiToken {
  id: string;
  name: string;
  token_prefix: string;
  scopes: string[];
  created_at: string;
  last_used_at: string | null;
  expires_at: string | null;
  revoked_at: string | null;
}

export interface AuditLog {
  id: string;
  action: string;
  target_type: string | null;
  target_id: string | null;
  details: Record<string, unknown>;
  user_id: string | null;
  ip_address: string | null;
  created_at: string;
}
