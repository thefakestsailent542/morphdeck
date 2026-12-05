"""Firestore-backed session & brief store with real-time pub/sub event bus."""

from __future__ import annotations

import asyncio
import logging
import uuid
from typing import Any, Dict, List, Optional, Set

from backend.config import get_settings
from backend.models import ActivityLogEntry, SituationState, utc_now_iso

logger = logging.getLogger("morphdeck.store")


class StateStore:
    def __init__(self) -> None:
        self._memory_sessions: Dict[str, SituationState] = {}
        self._memory_briefs: Dict[str, Dict[str, Any]] = {}
        self._sse_subscribers: Dict[str, Set[asyncio.Queue]] = {}
        self._live_alert_queues: Dict[str, Set[asyncio.Queue]] = {}
        self._firestore_client = None
        self._firestore_enabled = False
        self._init_firestore()

    def _init_firestore(self) -> None:
        settings = get_settings()
        if not settings.gcp_project:
            logger.info("GOOGLE_CLOUD_PROJECT not set; using in-memory store for local dev.")
            return
        try:
            from google.cloud import firestore

            self._firestore_client = firestore.Client(project=settings.gcp_project)
            self._firestore_enabled = True
            logger.info("Firestore connected for project %s", settings.gcp_project)
        except Exception as exc:
            logger.warning("Firestore unavailable (%s); falling back to in-memory store.", exc)
            self._firestore_enabled = False

    @property
    def backend_name(self) -> str:
        return "firestore" if self._firestore_enabled else "memory"

    def create_session(self) -> SituationState:
        session_id = uuid.uuid4().hex[:10]
        state = SituationState(session_id=session_id)
        self.save_session(state)
        return state

    def get_session(self, session_id: str) -> Optional[SituationState]:
        if session_id in self._memory_sessions:
            return self._memory_sessions[session_id]
        if self._firestore_enabled and self._firestore_client:
            try:
                snap = self._firestore_client.collection("sessions").document(session_id).get()
                if snap.exists:
                    state = SituationState.model_validate(snap.to_dict())
                    self._memory_sessions[session_id] = state
                    return state
            except Exception as exc:
                logger.warning("Firestore get_session error: %s", exc)
        return None

    def save_session(self, state: SituationState) -> None:
        state.updated_at = utc_now_iso()
        self._memory_sessions[state.session_id] = state
        if self._firestore_enabled and self._firestore_client:
            try:
                self._firestore_client.collection("sessions").document(state.session_id).set(
                    state.model_dump()
                )
            except Exception as exc:
                logger.warning("Firestore save_session error: %s", exc)

    def add_log(
        self,
        state: SituationState,
        actor: str,
        message: str,
        level: str = "info",
    ) -> ActivityLogEntry:
        entry = ActivityLogEntry(
            id=uuid.uuid4().hex[:8],
            actor=actor,
            message=message,
            level=level,  # type: ignore[arg-type]
        )
        state.activity_log.insert(0, entry)
        state.activity_log = state.activity_log[:40]
        self.save_session(state)
        return entry

    def save_brief(self, brief_id: str, payload: Dict[str, Any]) -> None:
        self._memory_briefs[brief_id] = payload
        if self._firestore_enabled and self._firestore_client:
            try:
                self._firestore_client.collection("briefs").document(brief_id).set(payload)
            except Exception as exc:
                logger.warning("Firestore save_brief error: %s", exc)

    def get_brief(self, brief_id: str) -> Optional[Dict[str, Any]]:
        if brief_id in self._memory_briefs:
            return self._memory_briefs[brief_id]
        if self._firestore_enabled and self._firestore_client:
            try:
                snap = self._firestore_client.collection("briefs").document(brief_id).get()
                if snap.exists:
                    data = snap.to_dict() or {}
                    self._memory_briefs[brief_id] = data
                    return data
            except Exception as exc:
                logger.warning("Firestore get_brief error: %s", exc)
        return None

    # --- Real-time SSE & Gemini Live Proactive Alert Bus ---

    def subscribe_events(self, session_id: str) -> asyncio.Queue:
        q: asyncio.Queue = asyncio.Queue(maxsize=100)
        self._sse_subscribers.setdefault(session_id, set()).add(q)
        return q

    def unsubscribe_events(self, session_id: str, q: asyncio.Queue) -> None:
        subs = self._sse_subscribers.get(session_id)
        if subs:
            subs.discard(q)

    async def publish_state(self, state: SituationState, event_type: str = "state_update") -> None:
        self.save_session(state)
        payload = {"type": event_type, "state": state.model_dump()}
        for q in list(self._sse_subscribers.get(state.session_id, set())):
            try:
                q.put_nowait(payload)
            except asyncio.QueueFull:
                pass

    def subscribe_live_alerts(self, session_id: str) -> asyncio.Queue:
        q: asyncio.Queue = asyncio.Queue(maxsize=25)
        self._live_alert_queues.setdefault(session_id, set()).add(q)
        return q

    def unsubscribe_live_alerts(self, session_id: str, q: asyncio.Queue) -> None:
        subs = self._live_alert_queues.get(session_id)
        if subs:
            subs.discard(q)

    async def push_live_alert(self, session_id: str, message: str) -> None:
        """Push a proactive agent discovery/conflict into any active Gemini Live Conductor."""
        for q in list(self._live_alert_queues.get(session_id, set())):
            try:
                q.put_nowait(message)
            except asyncio.QueueFull:
                pass
        for q in list(self._sse_subscribers.get(session_id, set())):
            try:
                q.put_nowait({"type": "proactive_alert", "message": message})
            except asyncio.QueueFull:
                pass


store = StateStore()
