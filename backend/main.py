"""MorphDeck FastAPI Server — single-container Cloud Run entry point."""

from __future__ import annotations

import asyncio
import json
import logging
import uuid
from pathlib import Path
from typing import Any, Dict

from fastapi import FastAPI, File, Form, HTTPException, Request, UploadFile, WebSocket
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import HTMLResponse, Response, StreamingResponse
from fastapi.staticfiles import StaticFiles
from google import genai
from google.genai import types

from backend.config import get_settings
from backend.executor import execute_action, generate_ics, render_brief_html
from backend.live_conductor import handle_live_websocket
from backend.models import (
    ActionDispatchRequest,
    AgentRedirectRequest,
    ConflictResolveRequest,
    ConstraintUpdateRequest,
    IngestTextRequest,
    OptionSelectRequest,
    PackLoadRequest,
    SourceArtifact,
    VoiceCommandRequest,
)
from backend.orchestrator import (
    _extract_json,
    _format_state_summary,
    _get_client,
    analyze_and_bootstrap,
    apply_agent_redirect,
    apply_conflict_resolution,
    apply_constraint_update,
    apply_option_selection,
    handle_incoming_update,
)
from backend.sample_packs import INCOMING_UPDATES, SAMPLE_PACKS
from backend.store import store
from backend.strategy_engine import (
    CustomIdeaRequest,
    CustomMissionRequest,
    EvaluateMoveRequest,
    IngeniousIdeaRequest,
    InventCardRequest,
    PublishPlanRequest,
    SuggestMoveRequest,
    evaluate_custom_idea,
    evaluate_move,
    generate_custom_mission,
    generate_ingenious_idea,
    invent_tactical_card,
    publish_strategy_plan,
    suggest_ai_move,
)

logging.basicConfig(level=logging.INFO)
logger = logging.getLogger("morphdeck.main")

app = FastAPI(title="MorphDeck — Ephemeral Workspace & Agent Control Engine")

app.add_middleware(
    CORSMiddleware,
    allow_origins=["*"],
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)


def _base_url(request: Request) -> str:
    proto = request.headers.get("x-forwarded-proto", request.url.scheme)
    host = request.headers.get("x-forwarded-host") or request.headers.get("host") or request.url.netloc
    return f"{proto}://{host}".rstrip("/")


@app.get("/api/health")
async def health() -> Dict[str, Any]:
    settings = get_settings()
    return {
        "status": "ok",
        "store": store.backend_name,
        "gcp_project": settings.gcp_project or None,
        "gemini_configured": bool(settings.gemini_api_key),
        "flash_model": settings.gemini_flash_model,
        "live_model": settings.gemini_live_model,
    }


@app.get("/api/packs")
async def list_packs() -> Dict[str, Any]:
    packs = [
        {
            "id": p["id"],
            "name": p["name"],
            "tagline": p["tagline"],
            "artifact_count": len(p["artifacts"]),  # type: ignore[arg-type]
        }
        for p in SAMPLE_PACKS.values()
    ]
    return {"packs": packs}


@app.post("/api/sessions")
async def create_session() -> Dict[str, Any]:
    state = store.create_session()
    return state.model_dump()


@app.get("/api/sessions/{session_id}")
async def get_session(session_id: str) -> Dict[str, Any]:
    state = store.get_session(session_id)
    if not state:
        raise HTTPException(status_code=404, detail="Session not found")
    return state.model_dump()


@app.get("/api/sessions/{session_id}/events")
async def stream_events(session_id: str) -> StreamingResponse:
    state = store.get_session(session_id)
    if not state:
        raise HTTPException(status_code=404, detail="Session not found")

    q = store.subscribe_events(session_id)

    async def event_gen():
        try:
            yield f"data: {json.dumps({'type': 'state_update', 'state': state.model_dump()})}\n\n"
            while True:
                try:
                    event = await asyncio.wait_for(q.get(), timeout=20.0)
                    yield f"data: {json.dumps(event)}\n\n"
                except asyncio.TimeoutError:
                    yield ": keepalive\n\n"
        finally:
            store.unsubscribe_events(session_id, q)

    return StreamingResponse(
        event_gen(),
        media_type="text/event-stream",
        headers={"Cache-Control": "no-cache", "X-Accel-Buffering": "no"},
    )


@app.post("/api/sessions/{session_id}/ingest")
async def ingest_artifacts(session_id: str, req: IngestTextRequest) -> Dict[str, Any]:
    state = store.get_session(session_id)
    if not state:
        raise HTTPException(status_code=404, detail="Session not found")
    for raw in req.artifacts:
        state.artifacts.append(
            SourceArtifact(
                id=uuid.uuid4().hex[:8],
                source_type=raw.get("source_type", "document"),  # type: ignore[arg-type]
                label=raw.get("label", "Dropped Source"),
                content=raw.get("content", ""),
            )
        )
    store.save_session(state)
    updated = await analyze_and_bootstrap(session_id, user_intent=req.user_intent)
    return updated.model_dump()


@app.post("/api/sessions/{session_id}/upload")
async def upload_file(
    session_id: str,
    file: UploadFile = File(...),
    user_intent: str = Form(""),
) -> Dict[str, Any]:
    """Multimodal ingestion for uploaded screenshots, PDFs, or text files."""
    state = store.get_session(session_id)
    if not state:
        raise HTTPException(status_code=404, detail="Session not found")

    raw_bytes = await file.read()
    mime = file.content_type or "application/octet-stream"
    filename = file.filename or "uploaded_file"

    if mime.startswith("text/") or filename.endswith((".txt", ".md", ".csv", ".eml")):
        extracted = raw_bytes.decode("utf-8", errors="replace")
        source_type = "document"
    else:
        # Use Gemini Flash multimodal extraction for images / PDFs
        settings = get_settings()
        client = _get_client()

        def _extract() -> str:
            resp = client.models.generate_content(
                model=settings.gemini_flash_model,
                contents=[
                    types.Part.from_bytes(data=raw_bytes, mime_type=mime),
                    "Extract all concrete facts, numbers, dates, constraints, names, and claims from this artifact verbatim and concisely.",
                ],
            )
            return resp.text or ""

        extracted = await asyncio.to_thread(_extract)
        source_type = "image" if mime.startswith("image/") else "document"

    artifact = SourceArtifact(
        id=uuid.uuid4().hex[:8],
        source_type=source_type,  # type: ignore[arg-type]
        label=f"Uploaded: {filename}",
        content=extracted,
        mime_type=mime,
    )

    if state.status == "empty":
        state.artifacts.append(artifact)
        store.save_session(state)
        updated = await analyze_and_bootstrap(session_id, user_intent=user_intent)
    else:
        updated = await handle_incoming_update(session_id, artifact)
    return updated.model_dump()


@app.post("/api/sessions/{session_id}/load-pack")
async def load_sample_pack(session_id: str, req: PackLoadRequest) -> Dict[str, Any]:
    pack = SAMPLE_PACKS.get(req.pack_id)
    if not pack:
        raise HTTPException(status_code=404, detail="Unknown sample pack")
    state = store.get_session(session_id)
    if not state:
        raise HTTPException(status_code=404, detail="Session not found")

    state.artifacts = [
        SourceArtifact(
            id=uuid.uuid4().hex[:8],
            source_type=a["source_type"],  # type: ignore[index]
            label=a["label"],  # type: ignore[index]
            content=a["content"],  # type: ignore[index]
        )
        for a in pack["artifacts"]  # type: ignore[union-attr]
    ]
    store.save_session(state)
    intent = req.user_intent.strip() or str(pack["default_intent"])
    updated = await analyze_and_bootstrap(session_id, user_intent=intent)
    return updated.model_dump()


@app.post("/api/sessions/{session_id}/inject-update")
async def inject_update(session_id: str, pack_id: str = "student_event_crisis") -> Dict[str, Any]:
    raw_upd = INCOMING_UPDATES.get(pack_id) or INCOMING_UPDATES["student_event_crisis"]
    artifact = SourceArtifact(
        id=uuid.uuid4().hex[:8],
        source_type="update",
        label=raw_upd["label"],
        content=raw_upd["content"],
    )
    updated = await handle_incoming_update(session_id, artifact)
    return updated.model_dump()


@app.post("/api/sessions/{session_id}/constraints")
async def update_constraint_endpoint(session_id: str, req: ConstraintUpdateRequest) -> Dict[str, Any]:
    updated = await apply_constraint_update(session_id, req.constraint_id, req.value, source=req.source)
    return updated.model_dump()


@app.post("/api/sessions/{session_id}/conflicts/resolve")
async def resolve_conflict_endpoint(session_id: str, req: ConflictResolveRequest) -> Dict[str, Any]:
    updated = await apply_conflict_resolution(session_id, req.conflict_id, req.resolution, source=req.source)
    return updated.model_dump()


@app.post("/api/sessions/{session_id}/options/select")
async def select_option_endpoint(session_id: str, req: OptionSelectRequest) -> Dict[str, Any]:
    updated = await apply_option_selection(session_id, req.option_id, source=req.source)
    return updated.model_dump()


@app.post("/api/sessions/{session_id}/agents/redirect")
async def redirect_agent_endpoint(session_id: str, req: AgentRedirectRequest) -> Dict[str, Any]:
    updated = await apply_agent_redirect(
        session_id, req.agent_id, req.directive, action=req.action, source=req.source
    )
    return updated.model_dump()


@app.post("/api/sessions/{session_id}/actions/dispatch")
async def dispatch_action_endpoint(
    session_id: str, req: ActionDispatchRequest, request: Request
) -> Dict[str, Any]:
    result = await execute_action(session_id, req, _base_url(request))
    return result.model_dump()


@app.post("/api/sessions/{session_id}/voice-command")
async def text_command_fallback(
    session_id: str, req: VoiceCommandRequest, request: Request
) -> Dict[str, Any]:
    """Natural-language steering fallback (uses the exact same agent mutations when mic is off)."""
    state = store.get_session(session_id)
    if not state:
        raise HTTPException(status_code=404, detail="Session not found")

    settings = get_settings()
    client = _get_client()
    agents_str = ", ".join(f"{a.id} ({a.name})" for a in state.agents)
    prompt = f"""Map this user command to one or more workspace control actions.
CURRENT STATE:
{_format_state_summary(state)}
AGENTS: {agents_str}
ACTIONS: {", ".join(f"{a.id} ({a.title})" for a in state.actions)}

USER COMMAND: "{req.command}"

Return ONLY JSON:
{{
  "reply": "One short confirmation sentence",
  "operations": [
    {{"op": "update_constraint", "constraint_id": "...", "value": 1500}},
    {{"op": "resolve_conflict", "conflict_id": "...", "resolution": "..."}},
    {{"op": "select_option", "option_id": "..."}},
    {{"op": "redirect_agent", "agent_id": "...", "directive": "...", "action": "redirect"}},
    {{"op": "dispatch_action", "action_id": "..."}}
  ]
}}
Include only the operations requested."""

    def _call() -> str:
        resp = client.models.generate_content(
            model=settings.gemini_flash_model,
            contents=prompt,
            config=types.GenerateContentConfig(response_mime_type="application/json", temperature=0.1),
        )
        return resp.text or "{}"

    parsed = _extract_json(await asyncio.to_thread(_call))
    for op in parsed.get("operations", []):
        kind = op.get("op")
        if kind == "update_constraint":
            await apply_constraint_update(session_id, str(op["constraint_id"]), op["value"], source="Conductor")
        elif kind == "resolve_conflict":
            await apply_conflict_resolution(
                session_id, str(op["conflict_id"]), str(op["resolution"]), source="Conductor"
            )
        elif kind == "select_option":
            await apply_option_selection(session_id, str(op["option_id"]), source="Conductor")
        elif kind == "redirect_agent":
            await apply_agent_redirect(
                session_id,
                str(op["agent_id"]),
                str(op.get("directive", "")),
                action=str(op.get("action", "redirect")),
                source="Conductor",
            )
        elif kind == "dispatch_action":
            await execute_action(
                session_id, ActionDispatchRequest(action_id=str(op["action_id"])), _base_url(request)
            )

    return {"reply": parsed.get("reply", "Command applied."), "operations": parsed.get("operations", [])}


@app.websocket("/ws/live/{session_id}")
async def live_ws(websocket: WebSocket, session_id: str) -> None:
    scheme = "https" if websocket.url.scheme == "wss" else "http"
    host = websocket.headers.get("host", "localhost:8080")
    await handle_live_websocket(websocket, session_id, f"{scheme}://{host}")


@app.post("/api/strategy/evaluate")
async def strategy_evaluate(req: EvaluateMoveRequest) -> Dict[str, Any]:
    ev = await evaluate_move(req)
    return ev.model_dump()


@app.post("/api/strategy/suggest")
async def strategy_suggest(req: SuggestMoveRequest) -> Dict[str, Any]:
    return await suggest_ai_move(req)


@app.post("/api/strategy/publish")
async def strategy_publish(req: PublishPlanRequest, request: Request) -> Dict[str, Any]:
    return await publish_strategy_plan(req, _base_url(request))


@app.post("/api/strategy/custom-mission")
async def strategy_custom_mission(req: CustomMissionRequest) -> Dict[str, Any]:
    return await generate_custom_mission(req)


@app.post("/api/strategy/invent-card")
async def strategy_invent_card(req: InventCardRequest) -> Dict[str, Any]:
    return await invent_tactical_card(req)


@app.post("/api/strategy/ingenious-idea")
async def strategy_ingenious_idea(req: IngeniousIdeaRequest) -> Dict[str, Any]:
    return await generate_ingenious_idea(req)


@app.post("/api/strategy/evaluate-custom-idea")
async def strategy_evaluate_custom_idea(req: CustomIdeaRequest) -> Dict[str, Any]:
    return await evaluate_custom_idea(req)


@app.get("/brief/{brief_id}", response_class=HTMLResponse)
async def public_brief_page(brief_id: str) -> HTMLResponse:
    brief = store.get_brief(brief_id)
    if not brief:
        raise HTTPException(status_code=404, detail="Brief not found")
    return HTMLResponse(content=render_brief_html(brief))


@app.get("/api/briefs/{brief_id}/calendar.ics")
async def download_ics(brief_id: str) -> Response:
    brief = store.get_brief(brief_id)
    if not brief:
        raise HTTPException(status_code=404, detail="Brief not found")
    ics_content = generate_ics(brief)
    return Response(
        content=ics_content,
        media_type="text/calendar; charset=utf-8",
        headers={"Content-Disposition": f'attachment; filename="morphdeck-{brief_id}.ics"'},
    )


# Serve built React/Vite SPA when present (single-container Cloud Run deployment)
FRONTEND_DIST = Path(__file__).resolve().parent.parent / "frontend" / "dist"
if FRONTEND_DIST.exists():
    app.mount("/", StaticFiles(directory=str(FRONTEND_DIST), html=True), name="frontend")
