"""Import every model so Alembic and `Base.metadata` see all tables."""

from app.models.analytics import AnalyticsEvent
from app.models.chat import Conversation, Feedback, Message
from app.models.identity import (
    ROLE_RANK,
    ROLES,
    ApiToken,
    AuditLog,
    AuthCode,
    Organization,
    OrganizationMember,
    PendingSignup,
    User,
)
from app.models.knowledge import Document, DocumentChunk, StoredFile
from app.models.operations import (
    AgentRun,
    EvalRun,
    GithubConnection,
    Incident,
    LlmCall,
    Repository,
    ToolExecution,
)

__all__ = [
    "ROLES", "ROLE_RANK", "AgentRun", "AnalyticsEvent", "ApiToken", "AuditLog", "AuthCode", "Conversation", "Document",
    "DocumentChunk", "EvalRun", "Feedback", "GithubConnection", "Incident", "LlmCall", "Message",
    "Organization", "OrganizationMember", "PendingSignup", "Repository", "StoredFile", "ToolExecution", "User",
]
