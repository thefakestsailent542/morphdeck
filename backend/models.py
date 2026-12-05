"""Pydantic schemas for MorphDeck's domain-agnostic Situation State and 6 UI primitives."""

from __future__ import annotations

from datetime import datetime, timezone
from typing import Any, Dict, List, Literal, Optional
from pydantic import BaseModel, Field


def utc_now_iso() -> str:
    return datetime.now(timezone.utc).isoformat()


class SourceArtifact(BaseModel):
    id: str
    source_type: Literal["email", "chat", "document", "voice", "image", "url", "update"] = "document"
    label: str
    content: str
    mime_type: Optional[str] = None
    added_at: str = Field(default_factory=utc_now_iso)


# --- The 6 Domain-Agnostic Action-Wired Primitives ---

class ConstraintItem(BaseModel):
    id: str
    label: str
    kind: str = "slider"
    value: Any
    unit: Optional[str] = None
    min_value: Optional[float] = None
    max_value: Optional[float] = None
    step: Optional[float] = None
    options: Optional[List[str]] = None
    affects_agents: List[str] = Field(default_factory=list)


class ConflictItem(BaseModel):
    id: str
    title: str
    severity: str = "high"
    source_a: str = ""
    source_b: str = ""
    description: str = ""
    status: str = "open"
    resolution_options: List[str] = Field(default_factory=list)
    chosen_resolution: Optional[str] = None


class AgentMissionPod(BaseModel):
    id: str
    name: str
    role: str = ""
    agent_type: str = "scout"
    status: str = "idle"
    current_task: str = ""
    directive: str = ""
    findings: List[str] = Field(default_factory=list)
    sources: List[Dict[str, str]] = Field(default_factory=list)
    depends_on: List[str] = Field(default_factory=list)
    last_updated: str = Field(default_factory=utc_now_iso)


class OptionItem(BaseModel):
    id: str
    title: str
    subtitle: str = ""
    metrics: Dict[str, str] = Field(default_factory=dict)
    pros: List[str] = Field(default_factory=list)
    risks: List[str] = Field(default_factory=list)
    source_url: Optional[str] = None
    selected: bool = False
    fits_constraints: bool = True
    conflict_note: Optional[str] = None


class DependencyStep(BaseModel):
    id: str
    time_or_order: str = ""
    title: str
    owner: str = ""
    status: str = "ready"
    note: str = ""
    depends_on: List[str] = Field(default_factory=list)


class ActionDispatchItem(BaseModel):
    id: str
    title: str
    channel: str = "brief"
    recipient: str = ""
    subject: str = ""
    body: str = ""
    calendar_start_iso: Optional[str] = None
    calendar_end_iso: Optional[str] = None
    calendar_location: Optional[str] = None
    status: str = "draft"
    dispatch_result: Optional[str] = None
    brief_url: Optional[str] = None
    ics_url: Optional[str] = None


class WorkspaceModule(BaseModel):
    id: str
    kind: Literal[
        "ConstraintDeck",
        "ConflictResolver",
        "AgentMissionPod",
        "LiveOptionMatrix",
        "DependencySequence",
        "ActionDispatchCard",
    ]
    title: str
    subtitle: str = ""
    priority: int = 1
    data: Dict[str, Any] = Field(default_factory=dict)
    updated_at: str = Field(default_factory=utc_now_iso)


class ActivityLogEntry(BaseModel):
    id: str
    timestamp: str = Field(default_factory=utc_now_iso)
    actor: str
    message: str
    level: Literal["info", "agent", "conflict", "action"] = "info"


class SituationState(BaseModel):
    session_id: str
    title: str = "New Workspace"
    domain_summary: str = ""
    objective: str = ""
    status: Literal["empty", "analyzing", "active", "dispatched"] = "empty"
    artifacts: List[SourceArtifact] = Field(default_factory=list)
    constraints: List[ConstraintItem] = Field(default_factory=list)
    conflicts: List[ConflictItem] = Field(default_factory=list)
    agents: List[AgentMissionPod] = Field(default_factory=list)
    options: List[OptionItem] = Field(default_factory=list)
    sequence: List[DependencyStep] = Field(default_factory=list)
    actions: List[ActionDispatchItem] = Field(default_factory=list)
    module_order: List[str] = Field(
        default_factory=lambda: [
            "ConflictResolver",
            "ConstraintDeck",
            "AgentMissionPod",
            "LiveOptionMatrix",
            "DependencySequence",
            "ActionDispatchCard",
        ]
    )
    activity_log: List[ActivityLogEntry] = Field(default_factory=list)
    published_brief_id: Optional[str] = None
    updated_at: str = Field(default_factory=utc_now_iso)


# --- API Request Models ---

class IngestTextRequest(BaseModel):
    artifacts: List[Dict[str, str]]
    user_intent: str = ""


class PackLoadRequest(BaseModel):
    pack_id: str
    user_intent: str = ""


class ConstraintUpdateRequest(BaseModel):
    constraint_id: str
    value: Any
    source: str = "ui"


class ConflictResolveRequest(BaseModel):
    conflict_id: str
    resolution: str
    source: str = "ui"


class OptionSelectRequest(BaseModel):
    option_id: str
    source: str = "ui"


class AgentRedirectRequest(BaseModel):
    agent_id: str
    directive: str
    action: Literal["redirect", "pause", "rerun"] = "redirect"
    source: str = "ui"


class ActionDispatchRequest(BaseModel):
    action_id: str
    subject: Optional[str] = None
    body: Optional[str] = None
    recipient: Optional[str] = None
    webhook_url: Optional[str] = None


class VoiceCommandRequest(BaseModel):
    command: str
