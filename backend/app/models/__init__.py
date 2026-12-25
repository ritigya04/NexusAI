"""Import every model so Alembic and `Base.metadata` see all tables."""

from app.models.chat import Conversation, Feedback, Message
from app.models.identity import ROLE_RANK, ROLES, ApiToken, AuditLog, Organization, OrganizationMember, User
from app.models.knowledge import Document, DocumentChunk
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
    "ROLES", "ROLE_RANK", "AgentRun", "ApiToken", "AuditLog", "Conversation", "Document",
    "DocumentChunk", "EvalRun", "Feedback", "GithubConnection", "Incident", "LlmCall", "Message",
    "Organization", "OrganizationMember", "Repository", "ToolExecution", "User",
]
