import uuid
from datetime import datetime
from typing import Any, Literal

from pydantic import BaseModel, Field

from app.schemas.common import ORMModel

Severity = Literal["sev1", "sev2", "sev3", "sev4"]
IncidentStatus = Literal["open", "investigating", "mitigated", "resolved"]


class IncidentCreate(BaseModel):
    title: str = Field(min_length=3, max_length=200)
    description: str = Field("", max_length=10_000)
    severity: Severity = "sev3"
    service: str | None = Field(None, max_length=100)
    environment: str | None = Field(None, max_length=50)
    logs: str = Field("", max_length=200_000)
    repository_id: uuid.UUID | None = None


class IncidentUpdate(BaseModel):
    title: str | None = Field(None, min_length=3, max_length=200)
    description: str | None = Field(None, max_length=10_000)
    severity: Severity | None = None
    status: IncidentStatus | None = None
    service: str | None = Field(None, max_length=100)
    environment: str | None = Field(None, max_length=50)
    logs: str | None = Field(None, max_length=200_000)
    resolution: str | None = Field(None, max_length=10_000)
    repository_id: uuid.UUID | None = None


class IncidentOut(ORMModel):
    id: uuid.UUID
    title: str
    description: str
    severity: str
    status: str
    service: str | None
    environment: str | None
    category: str | None
    repository_id: uuid.UUID | None
    created_at: datetime
    updated_at: datetime
    resolved_at: datetime | None
    has_report: bool = False


class IncidentDetail(IncidentOut):
    logs: str
    log_analysis: dict
    report: dict
    resolution: str | None


class SimilarIncidentsRequest(BaseModel):
    query: str = Field(min_length=3, max_length=4000)
    limit: int = Field(5, ge=1, le=20)


class SimilarIncident(BaseModel):
    id: uuid.UUID
    title: str
    status: str
    severity: str
    category: str | None
    resolution: str | None
    score: float
    created_at: datetime


class IncidentLogsOut(BaseModel):
    incident_id: uuid.UUID
    title: str
    service: str | None
    environment: str | None
    logs: str
    truncated: bool


# --- GitHub ---
class GithubConnectRequest(BaseModel):
    token: str = Field(min_length=20, max_length=255)


class GithubStatus(BaseModel):
    connected: bool
    github_login: str | None = None
    token_hint: str | None = None
    scopes: str | None = None
    connected_at: datetime | None = None


class RepoSummary(BaseModel):
    full_name: str
    description: str | None
    private: bool
    language: str | None
    updated_at: str | None
    html_url: str | None
    tracked: bool = False


class TrackRepoRequest(BaseModel):
    full_name: str = Field(pattern=r"^[A-Za-z0-9_.-]+/[A-Za-z0-9_.-]+$", max_length=200)


class RepositoryOut(ORMModel):
    id: uuid.UUID
    full_name: str
    default_branch: str
    description: str | None
    private: bool
    language: str | None
    html_url: str | None
    analysis: dict
    analyzed_at: datetime | None
    created_at: datetime


class CreateIssueRequest(BaseModel):
    title: str = Field(min_length=3, max_length=256)
    body: str = Field("", max_length=20_000)
    labels: list[str] = Field(default_factory=list, max_length=10)
    confirm: bool = Field(False, description="Must be true. Creating an issue is an external, visible action.")


# --- Agents ---
class AgentRunOut(ORMModel):
    id: uuid.UUID
    incident_id: uuid.UUID | None
    workflow: str
    status: str
    current_step: str | None
    steps: list
    proposed_actions: list
    result: dict
    error: str | None
    created_at: datetime
    started_at: datetime | None
    finished_at: datetime | None


class ApprovalRequest(BaseModel):
    approved_action_ids: list[str] = Field(default_factory=list)
    comment: str | None = Field(None, max_length=1000)


class ToolExecutionOut(ORMModel):
    id: uuid.UUID
    agent_run_id: uuid.UUID | None
    tool_name: str
    source: str
    status: str
    input: dict
    output_summary: str | None
    error: str | None
    latency_ms: int
    created_at: datetime


# --- Evaluation ---
class EvalItem(BaseModel):
    question: str = Field(min_length=3, max_length=1000)
    expected_documents: list[str] = Field(default_factory=list, description="Document titles or filenames")
    expected_phrases: list[str] = Field(default_factory=list, description="Phrases a relevant chunk contains")
    reference_answer: str | None = Field(None, max_length=4000)


class EvalRunCreate(BaseModel):
    name: str = Field("Retrieval evaluation", max_length=120)
    items: list[EvalItem] = Field(min_length=1, max_length=100)
    top_k: int = Field(5, ge=1, le=20)
    configurations: list[Literal["dense", "sparse", "hybrid", "hybrid_rerank"]] = Field(
        default_factory=lambda: ["dense", "sparse", "hybrid", "hybrid_rerank"])
    evaluate_generation: bool = Field(False, description="Also generate answers and judge them with the LLM")


class EvalRunOut(ORMModel):
    id: uuid.UUID
    name: str
    status: str
    config: dict
    summary: dict
    item_count: int
    error: str | None
    created_at: datetime


class EvalRunDetail(EvalRunOut):
    results: list[Any]
    dataset: list[Any]
