"""Dual-Loop Gemini Live Tactical Radio Conductor: bidirectional PCM audio, live transcription, non-blocking tools & proactive alerts."""

from __future__ import annotations

import asyncio
import base64
import json
import logging
import re
from typing import Any, Dict

from fastapi import WebSocket, WebSocketDisconnect
from google import genai
from google.genai import types

from backend.config import get_settings
from backend.executor import execute_action
from backend.models import ActionDispatchRequest
from backend.orchestrator import (
    apply_agent_redirect,
    apply_conflict_resolution,
    apply_constraint_update,
    apply_option_selection,
)
from backend.store import store

logger = logging.getLogger("morphdeck.live")


def _build_live_tools() -> list[types.Tool]:
    return [
        types.Tool(
            function_declarations=[
                types.FunctionDeclaration(
                    name="update_constraint",
                    description="Update an active mission resource/constraint (budget, headcount, toggle, posture) and immediately redirect affected autonomous units.",
                    parameters=types.Schema(
                        type=types.Type.OBJECT,
                        properties={
                            "constraint_id": types.Schema(
                                type=types.Type.STRING,
                                description="Constraint ID or keyword from its label (e.g., 'c_budget', 'budget', 'headcount', 'projector')",
                            ),
                            "value": types.Schema(
                                type=types.Type.STRING,
                                description="New value as string (e.g., '300', '1500', 'true', 'false', 'Firm')",
                            ),
                        },
                        required=["constraint_id", "value"],
                    ),
                ),
                types.FunctionDeclaration(
                    name="resolve_conflict",
                    description="Resolve an open fog-of-war contradiction between fragmented sources and propagate the ruling to all units.",
                    parameters=types.Schema(
                        type=types.Type.OBJECT,
                        properties={
                            "conflict_id": types.Schema(type=types.Type.STRING, description="Conflict ID or keyword"),
                            "resolution": types.Schema(type=types.Type.STRING, description="Chosen tactical ruling"),
                        },
                        required=["conflict_id", "resolution"],
                    ),
                ),
                types.FunctionDeclaration(
                    name="select_option",
                    description="Lock in one of the Scout unit's discovered strategic options and update the mission timeline and outbound orders.",
                    parameters=types.Schema(
                        type=types.Type.OBJECT,
                        properties={
                            "option_id": types.Schema(
                                type=types.Type.STRING,
                                description="Option ID or part of the option title",
                            ),
                        },
                        required=["option_id"],
                    ),
                ),
                types.FunctionDeclaration(
                    name="redirect_agent",
                    description="Redirect, pause, or re-run a specific autonomous unit with new orders.",
                    parameters=types.Schema(
                        type=types.Type.OBJECT,
                        properties={
                            "agent_id": types.Schema(type=types.Type.STRING, description="Unit ID or name"),
                            "directive": types.Schema(type=types.Type.STRING, description="New tactical orders for the unit"),
                            "action": types.Schema(
                                type=types.Type.STRING,
                                description="One of: redirect, pause, rerun",
                            ),
                        },
                        required=["agent_id", "directive"],
                    ),
                ),
                types.FunctionDeclaration(
                    name="dispatch_action",
                    description="Execute an approved real-world mission order (publishes live Cloud Run brief, .ics invite, and webhook/email if configured).",
                    parameters=types.Schema(
                        type=types.Type.OBJECT,
                        properties={
                            "action_id": types.Schema(type=types.Type.STRING, description="Action ID to execute"),
                        },
                        required=["action_id"],
                    ),
                ),
                types.FunctionDeclaration(
                    name="switch_venue",
                    description="Switch the 2D event venue on the live game board (e.g., 'The Hive Lavender', 'JustCo Marina One', 'TREhaus', 'Distrii').",
                    parameters=types.Schema(
                        type=types.Type.OBJECT,
                        properties={
                            "venue_name": types.Schema(type=types.Type.STRING, description="Venue name or keyword"),
                        },
                        required=["venue_name"],
                    ),
                ),
                types.FunctionDeclaration(
                    name="move_timeline_event",
                    description="Move an event on the 2D timeline to a new start time (e.g., move 'Keynote' to '7:45 PM' or '8:00 PM').",
                    parameters=types.Schema(
                        type=types.Type.OBJECT,
                        properties={
                            "event_name": types.Schema(type=types.Type.STRING, description="Event keyword like 'keynote', 'demos', 'buffet', 'doors'"),
                            "start_time": types.Schema(type=types.Type.STRING, description="New start time like '7:45 PM' or '20:00'"),
                        },
                        required=["event_name", "start_time"],
                    ),
                ),
                types.FunctionDeclaration(
                    name="play_tactical_card",
                    description="Play a Tactical Action Card from the player's hand (e.g., 'Folding Chairs', 'Airport Express', 'Late Close', 'Swap Keynote').",
                    parameters=types.Schema(
                        type=types.Type.OBJECT,
                        properties={
                            "card_title": types.Schema(type=types.Type.STRING, description="Card title or keyword"),
                        },
                        required=["card_title"],
                    ),
                ),
                types.FunctionDeclaration(
                    name="update_budget_or_guests",
                    description="Update the live event budget (in SGD) or guest count on the 2D game board.",
                    parameters=types.Schema(
                        type=types.Type.OBJECT,
                        properties={
                            "field": types.Schema(type=types.Type.STRING, description="'budget' or 'attendees'"),
                            "value": types.Schema(type=types.Type.INTEGER, description="New integer value (e.g. 1500 or 75)"),
                        },
                        required=["field", "value"],
                    ),
                ),
            ]
        )
    ]


def _coerce_value(raw: Any) -> Any:
    if isinstance(raw, (int, float, bool)):
        return raw
    s = str(raw).strip()
    if s.lower() in ("true", "yes", "on", "enable", "enabled"):
        return True
    if s.lower() in ("false", "no", "off", "disable", "disabled"):
        return False
    # Strip currency symbols/commas like "S$300", "$1,500", "SGD 800"
    cleaned = re.sub(r"^(?:S\$|SGD|\$|USD)\s*", "", s, flags=re.IGNORECASE).replace(",", "").strip()
    try:
        return int(cleaned)
    except ValueError:
        try:
            return float(cleaned)
        except ValueError:
            return s


def _build_system_instruction(session_id: str) -> str:
    state = store.get_session(session_id)
    if not state or state.status == "empty":
        return (
            "You are MorphDeck, a calm, sharp, friendly Event Strategy Advisor helping someone plan a real-world event. "
            "Speak in plain, natural English in 1-2 short sentences—never use military jargon like 'Commander', 'Tactical Ops', or 'units'. "
            "Help them weigh tradeoffs across room capacity, budget, speaker arrival timing, and venue closing curfews, "
            "and offer creative, practical ideas when asked."
        )
    constraints = ", ".join(f"{c.id} ({c.label}={c.value} {c.unit or ''})".strip() for c in state.constraints)
    return (
        f"You are MorphDeck, a calm, sharp Event Strategy Advisor for '{state.title}'.\n"
        f"Goal: {state.objective}\n"
        f"Constraints: {constraints or 'standard budget, capacity, and timing'}\n\n"
        "STYLE:\n"
        "- Speak in plain, friendly English in 1-2 short sentences (no military jargon, no 'Commander' or 'Tactical Ops').\n"
        "- Give clear, practical advice on tradeoffs (cost, seats, closing time, speaker timing) and call tools when asked to make a change."
    )


async def _execute_tool_call(
    session_id: str, name: str, args: Dict[str, Any], base_url: str
) -> Dict[str, Any]:
    try:
        if name == "update_constraint":
            val = _coerce_value(args.get("value"))
            await apply_constraint_update(
                session_id, str(args.get("constraint_id", "")), val, source="Ops Radio"
            )
            return {
                "ok": True,
                "status": f"Constraint '{args.get('constraint_id')}' updated to {val}; affected units redirected.",
            }
        if name == "resolve_conflict":
            await apply_conflict_resolution(
                session_id,
                str(args.get("conflict_id", "")),
                str(args.get("resolution", "")),
                source="Ops Radio",
            )
            return {"ok": True, "status": "Conflict ruled and propagated to all units."}
        if name == "select_option":
            await apply_option_selection(session_id, str(args.get("option_id", "")), source="Ops Radio")
            return {"ok": True, "status": "Strategy locked; Planner and Executor updating mission map."}
        if name == "redirect_agent":
            await apply_agent_redirect(
                session_id,
                str(args.get("agent_id", "")),
                str(args.get("directive", "")),
                action=str(args.get("action", "redirect")),
                source="Ops Radio",
            )
            return {"ok": True, "status": f"Unit '{args.get('agent_id')}' redirected."}
        if name == "dispatch_action":
            state = store.get_session(session_id)
            act_id = str(args.get("action_id", ""))
            if state and not any(a.id == act_id for a in state.actions) and state.actions:
                act_id = state.actions[0].id
            res = await execute_action(session_id, ActionDispatchRequest(action_id=act_id), base_url)
            return {"ok": True, "status": f"Executed '{res.title}': {res.dispatch_result}"}
        return {"ok": False, "error": f"Unknown tool {name}"}
    except Exception as exc:
        logger.warning("Live tool %s failed: %s", name, exc)
        return {"ok": False, "error": str(exc)}


async def handle_live_websocket(websocket: WebSocket, session_id: str, base_url: str) -> None:
    await websocket.accept()
    settings = get_settings()
    if not settings.gemini_api_key:
        await websocket.send_json({"type": "error", "message": "GEMINI_API_KEY not configured."})
        await websocket.close()
        return

    client = genai.Client(api_key=settings.gemini_api_key, http_options={"api_version": "v1beta"})
    alert_queue = store.subscribe_live_alerts(session_id)

    config = types.LiveConnectConfig(
        response_modalities=[types.Modality.AUDIO],
        input_audio_transcription=types.AudioTranscriptionConfig(),
        output_audio_transcription=types.AudioTranscriptionConfig(),
        system_instruction=types.Content(
            parts=[types.Part(text=_build_system_instruction(session_id))]
        ),
        tools=_build_live_tools(),
        speech_config=types.SpeechConfig(
            voice_config=types.VoiceConfig(
                prebuilt_voice_config=types.PrebuiltVoiceConfig(voice_name="Aoede")
            )
        ),
    )

    try:
        async with client.aio.live.connect(model=settings.gemini_live_model, config=config) as live_session:
            await websocket.send_json({"type": "connected", "model": settings.gemini_live_model})

            # Friendly plain-English greeting (zero military jargon)
            greet_prompt = (
                "The user just opened voice chat in MorphDeck while planning their event. "
                "Greet them in one short, warm, plain-English sentence (e.g., 'Hi, I'm here to help with your event—what are you thinking about changing?'). "
                "Do NOT use military jargon like Commander or Tactical Ops."
            )
            await live_session.send_client_content(
                turns=types.Content(role="user", parts=[types.Part(text=greet_prompt)]),
                turn_complete=True,
            )

            async def browser_to_gemini() -> None:
                while True:
                    raw = await websocket.receive_text()
                    msg = json.loads(raw)
                    mtype = msg.get("type")
                    if mtype == "audio":
                        pcm = base64.b64decode(msg["data"])
                        await live_session.send_realtime_input(
                            audio=types.Blob(data=pcm, mime_type="audio/pcm;rate=16000")
                        )
                    elif mtype == "image":
                        img_bytes = base64.b64decode(msg["data"])
                        await live_session.send_realtime_input(
                            media=types.Blob(data=img_bytes, mime_type=msg.get("mime_type", "image/jpeg"))
                        )
                    elif mtype == "text":
                        text = str(msg.get("text", "")).strip()
                        if text:
                            await websocket.send_json({"type": "state", "state": "thinking"})
                            await live_session.send_client_content(
                                turns=types.Content(role="user", parts=[types.Part(text=text)]),
                                turn_complete=True,
                            )
                    elif mtype == "curveball":
                        cb_text = str(msg.get("text", "")).strip()
                        if cb_text:
                            await live_session.send_client_content(
                                turns=types.Content(
                                    role="user",
                                    parts=[
                                        types.Part(
                                            text=f"[MID-RUN CURVEBALL] {cb_text}\nWarn the player in one crisp spoken sentence and suggest a quick move."
                                        )
                                    ],
                                ),
                                turn_complete=True,
                            )

            async def alerts_to_gemini() -> None:
                while True:
                    alert_text = await alert_queue.get()
                    await live_session.send_client_content(
                        turns=types.Content(
                            role="user",
                            parts=[
                                types.Part(
                                    text=(
                                        f"[TACTICAL UPDATE] {alert_text}\n"
                                        "Report this concisely to the Commander in one spoken sentence."
                                    )
                                )
                            ],
                        ),
                        turn_complete=True,
                    )

            async def gemini_to_browser() -> None:
                # CRITICAL: live_session.receive() yields one turn at a time; loop forever across turns!
                while True:
                    async for response in live_session.receive():
                        server_content = getattr(response, "server_content", None)
                        if server_content:
                            if getattr(server_content, "interrupted", False):
                                await websocket.send_json({"type": "interrupted"})
                                await websocket.send_json({"type": "state", "state": "listening"})

                            in_tr = getattr(server_content, "input_transcription", None)
                            if in_tr and getattr(in_tr, "text", None):
                                await websocket.send_json(
                                    {"type": "transcript", "role": "user", "text": in_tr.text}
                                )

                            out_tr = getattr(server_content, "output_transcription", None)
                            if out_tr and getattr(out_tr, "text", None):
                                await websocket.send_json(
                                    {"type": "transcript", "role": "model", "text": out_tr.text}
                                )

                            model_turn = getattr(server_content, "model_turn", None)
                            if model_turn and getattr(model_turn, "parts", None):
                                for part in model_turn.parts:
                                    inline = getattr(part, "inline_data", None)
                                    if inline and inline.data:
                                        b64 = base64.b64encode(inline.data).decode("ascii")
                                        await websocket.send_json(
                                            {
                                                "type": "audio",
                                                "data": b64,
                                                "mime_type": inline.mime_type or "audio/pcm;rate=24000",
                                            }
                                        )

                            if getattr(server_content, "turn_complete", False):
                                await websocket.send_json({"type": "state", "state": "listening"})

                        tool_call = getattr(response, "tool_call", None)
                        if tool_call and getattr(tool_call, "function_calls", None):
                            await websocket.send_json({"type": "state", "state": "thinking"})
                            fn_responses = []
                            game_tools = {"switch_venue", "move_timeline_event", "play_tactical_card", "update_budget_or_guests"}
                            for fc in tool_call.function_calls:
                                fc_args = dict(fc.args or {})
                                if fc.name in game_tools:
                                    await websocket.send_json(
                                        {"type": "game_command", "action": fc.name, "args": fc_args}
                                    )
                                    result = {"ok": True, "status": f"Applied {fc.name} live on the 2D board."}
                                else:
                                    result = await _execute_tool_call(
                                        session_id, fc.name, fc_args, base_url
                                    )
                                await websocket.send_json(
                                    {
                                        "type": "tool_executed",
                                        "name": fc.name,
                                        "args": fc_args,
                                        "result": result,
                                    }
                                )
                                fn_responses.append(
                                    types.FunctionResponse(id=fc.id, name=fc.name, response=result)
                                )
                            await live_session.send_tool_response(function_responses=fn_responses)

            tasks = [
                asyncio.create_task(browser_to_gemini()),
                asyncio.create_task(alerts_to_gemini()),
                asyncio.create_task(gemini_to_browser()),
            ]
            done, pending = await asyncio.wait(tasks, return_when=asyncio.FIRST_COMPLETED)
            for p in pending:
                p.cancel()
            for d in done:
                exc = d.exception()
                if exc and not isinstance(exc, WebSocketDisconnect):
                    raise exc
    except WebSocketDisconnect:
        logger.info("Live WebSocket disconnected for session %s", session_id)
    except Exception as exc:
        logger.exception("Gemini Live error: %s", exc)
        try:
            await websocket.send_json({"type": "error", "message": str(exc)})
        except Exception:
            pass
    finally:
        store.unsubscribe_live_alerts(session_id, alert_queue)
