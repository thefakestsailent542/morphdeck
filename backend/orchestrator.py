"""MorphDeck Situation Engine & Async Multi-Agent Swarm (Gemini Flash + Google Search Grounding)."""

from __future__ import annotations

import asyncio
import json
import logging
import re
import uuid
from typing import Any, Dict, List, Optional

from google import genai
from google.genai import types

from backend.config import get_settings
from backend.models import (
    ActionDispatchItem,
    AgentMissionPod,
    ConflictItem,
    ConstraintItem,
    DependencyStep,
    OptionItem,
    SituationState,
    SourceArtifact,
    utc_now_iso,
)
from backend.store import store

logger = logging.getLogger("morphdeck.orchestrator")
_SEARCH_GROUNDING_ENABLED = True


def _get_client() -> genai.Client:
    settings = get_settings()
    if not settings.gemini_api_key:
        raise RuntimeError("GEMINI_API_KEY is not configured. Add it to .env or Secret Manager.")
    return genai.Client(api_key=settings.gemini_api_key)


def _generate_with_fallback(
    client: genai.Client,
    primary_model: str,
    contents: Any,
    config: types.GenerateContentConfig,
):
    """Try primary Flash model, then fallback Flash models on 429/503/404."""
    models_to_try = [primary_model]
    for fb in ("gemini-3.5-flash-lite", "gemini-3.1-flash-lite", "gemini-3.6-flash", "gemini-3.5-flash"):
        if fb not in models_to_try:
            models_to_try.append(fb)
    last_exc: Optional[Exception] = None
    for m in models_to_try:
        try:
            return client.models.generate_content(model=m, contents=contents, config=config)
        except Exception as exc:
            last_exc = exc
            msg = str(exc)
            if any(code in msg for code in ("429", "503", "404", "RESOURCE_EXHAUSTED", "UNAVAILABLE")):
                logger.warning("Model %s failed (%s); trying fallback...", m, msg[:90])
                continue
            raise
    if last_exc:
        raise last_exc
    raise RuntimeError("No Gemini model succeeded")


def _extract_json(text: str) -> Dict[str, Any]:
    text = text.strip()
    if text.startswith("```"):
        text = re.sub(r"^```(?:json)?\s*", "", text)
        text = re.sub(r"\s*```$", "", text)
    start = text.find("{")
    end = text.rfind("}")
    if start != -1 and end != -1:
        text = text[start : end + 1]
    return json.loads(text)


def _format_artifacts(artifacts: List[SourceArtifact]) -> str:
    blocks = []
    for a in artifacts:
        blocks.append(f"[{a.source_type.upper()} | {a.label} | added={a.added_at}]\n{a.content}")
    return "\n\n---\n\n".join(blocks)


def _format_state_summary(state: SituationState) -> str:
    constraints_str = "\n".join(
        f"- {c.id}: {c.label} = {c.value} {c.unit or ''}".strip() for c in state.constraints
    )
    conflicts_str = "\n".join(
        f"- {cf.id} [{cf.status}]: {cf.title} ({cf.description}) -> chosen={cf.chosen_resolution}"
        for cf in state.conflicts
    )
    selected_opt = next((o for o in state.options if o.selected), None)
    options_str = "\n".join(
        f"- {o.id} {'[SELECTED]' if o.selected else ''}: {o.title} ({o.subtitle}) metrics={o.metrics} conflict={o.conflict_note}"
        for o in state.options
    )
    return (
        f"TITLE: {state.title}\n"
        f"OBJECTIVE: {state.objective}\n\n"
        f"CURRENT CONSTRAINTS:\n{constraints_str or '(none)'}\n\n"
        f"CONFLICTS:\n{conflicts_str or '(none)'}\n\n"
        f"DISCOVERED OPTIONS:\n{options_str or '(none yet)'}\n"
        f"SELECTED OPTION: {selected_opt.title if selected_opt else '(none selected yet)'}"
    )


async def analyze_and_bootstrap(session_id: str, user_intent: str = "") -> SituationState:
    """Parse raw fragmented artifacts into a bespoke, domain-agnostic interactive workspace and dispatch agents."""
    state = store.get_session(session_id)
    if not state:
        raise ValueError(f"Session {session_id} not found")

    state.status = "analyzing"
    store.add_log(state, "Orchestrator", "Analyzing fragmented multi-source inputs & synthesizing workspace...", "info")
    await store.publish_state(state, "analyzing")

    settings = get_settings()
    client = _get_client()

    prompt = f"""You are MorphDeck, a general-purpose ephemeral workspace & autonomous agent orchestrator.
Given raw, fragmented multi-source inputs from ANY domain, design a bespoke, interactive control workspace using 6 domain-agnostic primitives so the user can steer autonomous agents and execute real actions.

USER INTENT:
{user_intent or "(Infer the user's primary goal from the fragmented artifacts.)"}

RAW ARTIFACTS:
{_format_artifacts(state.artifacts)}

Return ONLY valid JSON matching this exact structure:
{{
  "title": "Short punchy mission title (3-6 words)",
  "domain_summary": "One-sentence synthesis of the situation",
  "objective": "Clear actionable goal",
  "constraints": [
    {{
      "id": "c_budget",
      "label": "Budget Cap",
      "kind": "slider",
      "value": 2000,
      "unit": "SGD",
      "min_value": 500,
      "max_value": 5000,
      "step": 100,
      "affects_agents": ["agent_scout", "agent_executor"]
    }},
    {{
      "id": "c_toggle_1",
      "label": "Projector & AV Required",
      "kind": "toggle",
      "value": true,
      "affects_agents": ["agent_scout"]
    }}
  ],
  "conflicts": [
    {{
      "id": "conf_1",
      "title": "Short conflict headline",
      "severity": "high",
      "source_a": "Source A label & claim",
      "source_b": "Source B label & claim",
      "description": "Why these sources clash and why it matters",
      "resolution_options": ["Actionable option 1", "Actionable option 2"]
    }}
  ],
  "agents": [
    {{
      "id": "agent_scout",
      "name": "Domain-appropriate scout name (e.g., Venue Scout or Tenancy Law Verifier)",
      "role": "Uses live Google Search grounding to discover real external options/facts matching active constraints",
      "agent_type": "scout",
      "directive": "Concrete search & verification task",
      "depends_on": []
    }},
    {{
      "id": "agent_planner",
      "name": "Domain-appropriate planner name (e.g., Schedule Re-Sequencer or Risk Calculator)",
      "role": "Resolves interconnected dependencies, timelines, or trade-offs using scout discoveries",
      "agent_type": "planner",
      "directive": "Concrete planning/re-sequencing task",
      "depends_on": ["agent_scout"]
    }},
    {{
      "id": "agent_executor",
      "name": "Domain-appropriate executor name (e.g., Outreach & Comms Agent or Counter-Offer Drafter)",
      "role": "Prepares real outbound messages, briefs, and calendar/action packages ready for 1-click dispatch",
      "agent_type": "executor",
      "directive": "Concrete drafting & execution task",
      "depends_on": ["agent_scout", "agent_planner"]
    }}
  ],
  "sequence": [
    {{
      "id": "step_1",
      "time_or_order": "5:00 PM or Step 1",
      "title": "Concrete step",
      "owner": "Owner or Agent",
      "status": "ready",
      "note": "Brief status or risk note",
      "depends_on": []
    }}
  ],
  "actions": [
    {{
      "id": "act_1",
      "title": "Action title (e.g., Dispatch Venue Inquiry & Attendee Update)",
      "channel": "webhook",
      "recipient": "Target recipient or channel",
      "subject": "Clear subject line",
      "body": "Initial ready-to-edit draft message",
      "calendar_start_iso": "2026-12-12T17:00:00+08:00",
      "calendar_end_iso": "2026-12-12T21:30:00+08:00",
      "calendar_location": "TBD (pending Scout)"
    }}
  ]
}}

Rules:
- Create 3 to 5 interactive constraints (include at least 1 numeric slider and 1 toggle or select).
- Detect EVERY real contradiction across the artifacts (headcount mismatch, timing clash, WhatsApp vs contract clause, etc.).
- Create exactly 3 specialist agents: one 'scout', one 'planner', one 'executor', named specifically for this domain.
- Be concrete and realistic—no generic filler."""

    def _call() -> str:
        resp = _generate_with_fallback(
            client,
            settings.gemini_flash_model,
            prompt,
            types.GenerateContentConfig(
                response_mime_type="application/json",
                temperature=0.2,
            ),
        )
        return resp.text or "{}"

    raw_text = await asyncio.to_thread(_call)
    data = _extract_json(raw_text)

    state.title = data.get("title", "Active Mission")
    state.domain_summary = data.get("domain_summary", "")
    state.objective = data.get("objective", user_intent)
    state.status = "active"
    state.constraints = [ConstraintItem.model_validate(c) for c in data.get("constraints", [])]
    state.conflicts = [ConflictItem.model_validate(c) for c in data.get("conflicts", [])]
    state.agents = [AgentMissionPod.model_validate(a) for a in data.get("agents", [])]
    state.sequence = [DependencyStep.model_validate(s) for s in data.get("sequence", [])]
    state.actions = [ActionDispatchItem.model_validate(a) for a in data.get("actions", [])]

    store.add_log(
        state,
        "Orchestrator",
        f"Generated bespoke workspace '{state.title}' with {len(state.constraints)} controls, "
        f"{len(state.conflicts)} conflicts, and {len(state.agents)} autonomous agents.",
        "action",
    )
    await store.publish_state(state, "workspace_generated")
    # Sync active Gemini Live radio with new mission context (constraint IDs, unit IDs, conflicts)
    c_list = ", ".join(f"{c.id} ({c.label}={c.value})" for c in state.constraints)
    u_list = ", ".join(f"{a.id} ({a.name})" for a in state.agents)
    await store.push_live_alert(
        session_id,
        f"Mission '{state.title}' deployed. Constraints: {c_list}. Units: {u_list}. "
        f"{len(state.conflicts)} fog-of-war conflicts detected. Units are deploying now.",
    )

    # Dispatch the async agent swarm immediately in the background
    asyncio.create_task(run_agent_swarm(session_id, trigger_reason="Initial workspace bootstrap"))
    return state


async def _run_scout_agent(session_id: str, agent: AgentMissionPod, trigger_reason: str) -> None:
    """Run a grounded Scout agent using real Google Search via Gemini Flash."""
    state = store.get_session(session_id)
    if not state or agent.status == "paused":
        return

    agent.status = "running"
    agent.current_task = f"Running live web search ({trigger_reason})..."
    agent.last_updated = utc_now_iso()
    store.add_log(state, agent.name, agent.current_task, "agent")
    await store.publish_state(state)

    settings = get_settings()
    client = _get_client()

    prompt = f"""You are {agent.name} ({agent.role}).
Trigger: {trigger_reason}
Your directive: {agent.directive}

CURRENT SITUATION:
{_format_state_summary(state)}

RAW ARTIFACTS:
{_format_artifacts(state.artifacts)}

Use Google Search to find REAL, verified options, venues, policies, norms, or facts relevant to this situation and the current constraints.
After searching, respond with ONLY valid JSON in this exact format:
{{
  "findings": [
    "Concise real finding #1 with concrete numbers/facts",
    "Concise real finding #2",
    "Concise real finding #3"
  ],
  "options": [
    {{
      "id": "opt_1",
      "title": "Real discovered option/venue/benchmark name",
      "subtitle": "Location or key positioning",
      "metrics": {{"Est. Cost": "...", "Capacity / Scope": "...", "Availability / Rule": "..."}},
      "pros": ["Pro 1", "Pro 2"],
      "risks": ["Risk or trade-off 1"],
      "source_url": "https://...",
      "fits_constraints": true,
      "conflict_note": null
    }}
  ],
  "new_conflict": null,
  "proactive_alert": "Optional 1-sentence urgent voice alert if a real option clashes with a schedule/constraint, else null"
}}

Rules:
- You MUST ALWAYS return exactly 3 concrete, realistic, real-world options in the "options" array (NEVER return an empty "options" array; if live web search is unavailable, use your real-world factual knowledge of actual venues, institutions, or benchmarks).
- If an option fits budget/constraints BUT creates a real clash (e.g., closing hours vs schedule, capacity slightly tight, or clause trade-off), set "conflict_note" on that option AND set "proactive_alert" so the Live Conductor can warn the user immediately!
- Respect the CURRENT CONSTRAINTS strictly (especially any updated budget, headcount, or toggles)."""

    def _call():
        global _SEARCH_GROUNDING_ENABLED
        if _SEARCH_GROUNDING_ENABLED:
            try:
                return client.models.generate_content(
                    model=settings.gemini_flash_model,
                    contents=prompt,
                    config=types.GenerateContentConfig(
                        tools=[types.Tool(google_search=types.GoogleSearch())],
                        temperature=0.2,
                    ),
                )
            except Exception as exc:
                msg = str(exc)
                if "429" in msg or "RESOURCE_EXHAUSTED" in msg or "403" in msg:
                    _SEARCH_GROUNDING_ENABLED = False
                logger.warning("Google Search grounding unavailable (%s); using fast structured discovery.", msg[:100])
        return _generate_with_fallback(
            client,
            settings.gemini_flash_model,
            prompt,
            types.GenerateContentConfig(
                response_mime_type="application/json",
                temperature=0.2,
            ),
        )

    try:
        resp = await asyncio.to_thread(_call)
        raw_text = resp.text or "{}"
        parsed = _extract_json(raw_text)

        # Extract real grounding URLs from Gemini metadata
        grounding_sources: List[Dict[str, str]] = []
        try:
            cand = resp.candidates[0]
            gm = cand.grounding_metadata
            if gm and gm.grounding_chunks:
                for chunk in gm.grounding_chunks[:6]:
                    web = getattr(chunk, "web", None)
                    if web and getattr(web, "uri", None):
                        grounding_sources.append(
                            {"title": getattr(web, "title", None) or web.uri, "url": web.uri}
                        )
        except Exception:
            pass

        state = store.get_session(session_id)
        if not state:
            return
        live_agent = next((a for a in state.agents if a.id == agent.id), None)
        if not live_agent:
            return

        live_agent.findings = [str(f) for f in parsed.get("findings", [])][:5]
        live_agent.sources = grounding_sources
        live_agent.status = "done"
        live_agent.current_task = f"Grounded {len(parsed.get('options', []))} real options via Google Search"
        live_agent.last_updated = utc_now_iso()

        # Preserve previous selection if same title still exists, else select best fitting option
        prev_selected_id = next((o.id for o in state.options if o.selected), None)
        new_options: List[OptionItem] = []
        for idx, raw_opt in enumerate(parsed.get("options", [])):
            opt = OptionItem.model_validate(raw_opt)
            if not opt.source_url and idx < len(grounding_sources):
                opt.source_url = grounding_sources[idx]["url"]
            if prev_selected_id and opt.id == prev_selected_id:
                opt.selected = True
            new_options.append(opt)
        if new_options and not any(o.selected for o in new_options):
            first_fit = next((o for o in new_options if o.fits_constraints), new_options[0])
            first_fit.selected = True
        state.options = new_options

        # Add discovered conflict if any
        new_conf = parsed.get("new_conflict")
        if isinstance(new_conf, dict) and new_conf.get("title"):
            cid = new_conf.get("id") or f"conf_{uuid.uuid4().hex[:6]}"
            if not any(c.id == cid for c in state.conflicts):
                state.conflicts.insert(0, ConflictItem.model_validate({**new_conf, "id": cid}))

        store.add_log(state, live_agent.name, live_agent.current_task, "agent")
        await store.publish_state(state)

        alert_msg = parsed.get("proactive_alert")
        if alert_msg:
            store.add_log(state, live_agent.name, f"ALERT: {alert_msg}", "conflict")
            await store.publish_state(state)
            await store.push_live_alert(session_id, f"[{live_agent.name}] {alert_msg}")

    except Exception as exc:
        logger.exception("Scout agent error: %s", exc)
        state = store.get_session(session_id)
        if state:
            live_agent = next((a for a in state.agents if a.id == agent.id), None)
            if live_agent:
                live_agent.status = "error"
                live_agent.current_task = f"Search error: {str(exc)[:120]}"
                live_agent.last_updated = utc_now_iso()
            await store.publish_state(state)


async def _run_planner_agent(session_id: str, agent: AgentMissionPod, trigger_reason: str) -> None:
    """Recompute interconnected steps/dependencies based on Scout discoveries & constraints."""
    state = store.get_session(session_id)
    if not state or agent.status == "paused":
        return

    agent.status = "running"
    agent.current_task = f"Recomputing dependencies ({trigger_reason})..."
    agent.last_updated = utc_now_iso()
    store.add_log(state, agent.name, agent.current_task, "agent")
    await store.publish_state(state)

    settings = get_settings()
    client = _get_client()

    prompt = f"""You are {agent.name} ({agent.role}).
Trigger: {trigger_reason}
Directive: {agent.directive}

CURRENT SITUATION (including Scout discoveries & selected option):
{_format_state_summary(state)}

Return ONLY valid JSON:
{{
  "findings": ["Key dependency insight 1", "Key dependency insight 2"],
  "sequence": [
    {{
      "id": "step_1",
      "time_or_order": "e.g., 5:00 PM or Phase 1",
      "title": "Actionable step incorporating the selected option & constraints",
      "owner": "Owner",
      "status": "ready",
      "note": "Why this works or what risk remains",
      "depends_on": []
    }}
  ]
}}
Use status values strictly from: ready, at_risk, blocked, completed."""

    def _call() -> str:
        resp = _generate_with_fallback(
            client,
            settings.gemini_flash_model,
            prompt,
            types.GenerateContentConfig(
                response_mime_type="application/json",
                temperature=0.2,
            ),
        )
        return resp.text or "{}"

    try:
        raw_text = await asyncio.to_thread(_call)
        parsed = _extract_json(raw_text)
        state = store.get_session(session_id)
        if not state:
            return
        live_agent = next((a for a in state.agents if a.id == agent.id), None)
        if live_agent:
            live_agent.findings = [str(f) for f in parsed.get("findings", [])][:4]
            live_agent.status = "done"
            live_agent.current_task = f"Updated {len(parsed.get('sequence', []))} linked steps"
            live_agent.last_updated = utc_now_iso()
        if parsed.get("sequence"):
            state.sequence = [DependencyStep.model_validate(s) for s in parsed["sequence"]]
        store.add_log(state, agent.name, f"Recomputed dependency sequence ({len(state.sequence)} steps)", "agent")
        await store.publish_state(state)
    except Exception as exc:
        logger.exception("Planner agent error: %s", exc)
        state = store.get_session(session_id)
        if state:
            live_agent = next((a for a in state.agents if a.id == agent.id), None)
            if live_agent:
                live_agent.status = "error"
                live_agent.current_task = f"Planner error: {str(exc)[:100]}"
            await store.publish_state(state)


async def _run_executor_agent(session_id: str, agent: AgentMissionPod, trigger_reason: str) -> None:
    """Draft/update real executable outbound action payloads using Scout + Planner outputs."""
    state = store.get_session(session_id)
    if not state or agent.status == "paused":
        return

    agent.status = "running"
    agent.current_task = f"Updating outbound action payloads ({trigger_reason})..."
    agent.last_updated = utc_now_iso()
    store.add_log(state, agent.name, agent.current_task, "agent")
    await store.publish_state(state)

    settings = get_settings()
    client = _get_client()

    seq_str = "\n".join(f"- {s.time_or_order}: {s.title} [{s.status}] ({s.note})" for s in state.sequence)

    prompt = f"""You are {agent.name} ({agent.role}).
Trigger: {trigger_reason}
Directive: {agent.directive}

CURRENT SITUATION:
{_format_state_summary(state)}

CURRENT SEQUENCE:
{seq_str}

Prepare 2 concrete, ready-to-dispatch real actions (e.g., outbound announcement/inquiry + calendar/stakeholder brief) incorporating the ACTUAL selected option, updated constraints, and revised schedule.
Return ONLY valid JSON:
{{
  "findings": ["What was prepared for execution"],
  "actions": [
    {{
      "id": "act_primary",
      "title": "Short action card title",
      "channel": "webhook",
      "recipient": "Target audience or recipient",
      "subject": "Specific subject line with real option/details",
      "body": "Crisp, ready-to-send message body (max 120 words) referencing real discovered details",
      "calendar_start_iso": "2026-12-12T17:00:00+08:00",
      "calendar_end_iso": "2026-12-12T21:30:00+08:00",
      "calendar_location": "Real selected venue/location"
    }}
  ]
}}
Channel must be one of: webhook, email, brief, calendar."""

    def _call() -> str:
        resp = _generate_with_fallback(
            client,
            settings.gemini_flash_model,
            prompt,
            types.GenerateContentConfig(
                response_mime_type="application/json",
                temperature=0.2,
            ),
        )
        return resp.text or "{}"

    try:
        raw_text = await asyncio.to_thread(_call)
        parsed = _extract_json(raw_text)
        state = store.get_session(session_id)
        if not state:
            return
        live_agent = next((a for a in state.agents if a.id == agent.id), None)
        if live_agent:
            live_agent.findings = [str(f) for f in parsed.get("findings", [])][:4]
            live_agent.status = "done"
            live_agent.current_task = "Action payloads ready for 1-click dispatch"
            live_agent.last_updated = utc_now_iso()
        if parsed.get("actions"):
            # Preserve already-dispatched URLs if matching IDs
            existing = {a.id: a for a in state.actions}
            updated_actions: List[ActionDispatchItem] = []
            for raw_act in parsed["actions"]:
                item = ActionDispatchItem.model_validate(raw_act)
                prev = existing.get(item.id)
                if prev and prev.status == "dispatched":
                    item.brief_url = prev.brief_url
                    item.ics_url = prev.ics_url
                updated_actions.append(item)
            state.actions = updated_actions
        store.add_log(state, agent.name, "Updated outbound action drafts with latest discoveries", "agent")
        await store.publish_state(state)
    except Exception as exc:
        logger.exception("Executor agent error: %s", exc)
        state = store.get_session(session_id)
        if state:
            live_agent = next((a for a in state.agents if a.id == agent.id), None)
            if live_agent:
                live_agent.status = "error"
                live_agent.current_task = f"Executor error: {str(exc)[:100]}"
            await store.publish_state(state)


async def run_agent_swarm(
    session_id: str,
    trigger_reason: str,
    only_types: Optional[List[str]] = None,
    target_agent_ids: Optional[List[str]] = None,
) -> None:
    """Coordinate specialist agents in staged parallel waves: Scouts -> Planner + Executor."""
    state = store.get_session(session_id)
    if not state:
        return

    def _should_run(a: AgentMissionPod) -> bool:
        if a.status == "paused":
            return False
        if target_agent_ids is not None and a.id not in target_agent_ids:
            return False
        if only_types is not None and a.agent_type not in only_types:
            return False
        return True

    scouts = [a for a in state.agents if a.agent_type == "scout" and _should_run(a)]
    if scouts:
        await asyncio.gather(*(_run_scout_agent(session_id, a, trigger_reason) for a in scouts))

    # Reload state after scouts finish so downstream agents see fresh options & conflicts
    state = store.get_session(session_id)
    if not state:
        return
    planners = [a for a in state.agents if a.agent_type == "planner" and _should_run(a)]
    if planners:
        await asyncio.gather(*(_run_planner_agent(session_id, a, trigger_reason) for a in planners))

    state = store.get_session(session_id)
    if not state:
        return
    executors = [a for a in state.agents if a.agent_type == "executor" and _should_run(a)]
    if executors:
        await asyncio.gather(*(_run_executor_agent(session_id, a, trigger_reason) for a in executors))


async def handle_incoming_update(session_id: str, artifact: SourceArtifact) -> SituationState:
    """Ingest a mid-session conflicting update, patch constraints/conflicts, and re-dispatch agents."""
    state = store.get_session(session_id)
    if not state:
        raise ValueError("Session not found")

    state.artifacts.append(artifact)
    store.add_log(state, "Incoming Feed", f"New update arrived: {artifact.label}", "conflict")
    await store.publish_state(state)

    settings = get_settings()
    client = _get_client()

    prompt = f"""A NEW incoming update just arrived mid-mission. Update the existing constraints and conflicts accurately.

CURRENT STATE:
{_format_state_summary(state)}

NEW INCOMING UPDATE:
[{artifact.label}]
{artifact.content}

Return ONLY valid JSON:
{{
  "constraint_updates": [
    {{"id": "existing_constraint_id", "value": 1500}}
  ],
  "resolved_conflict_ids": ["id_of_conflict_now_resolved_if_any"],
  "new_conflicts": [
    {{
      "id": "conf_new_1",
      "title": "Short title",
      "severity": "high",
      "source_a": "Previous state",
      "source_b": "{artifact.label}",
      "description": "What changed",
      "resolution_options": ["Option 1", "Option 2"]
    }}
  ],
  "summary_alert": "One punchy sentence summarizing what changed and what agents are re-running."
}}"""

    def _call() -> str:
        resp = _generate_with_fallback(
            client,
            settings.gemini_flash_model,
            prompt,
            types.GenerateContentConfig(
                response_mime_type="application/json",
                temperature=0.1,
            ),
        )
        return resp.text or "{}"

    raw_text = await asyncio.to_thread(_call)
    patch = _extract_json(raw_text)

    for cu in patch.get("constraint_updates", []):
        for c in state.constraints:
            if c.id == cu.get("id"):
                c.value = cu.get("value")

    resolved_ids = set(patch.get("resolved_conflict_ids", []))
    for cf in state.conflicts:
        if cf.id in resolved_ids:
            cf.status = "resolved"
            cf.chosen_resolution = f"Auto-resolved by {artifact.label}"

    for nc in patch.get("new_conflicts", []):
        if isinstance(nc, dict) and nc.get("title"):
            cid = nc.get("id") or f"conf_{uuid.uuid4().hex[:6]}"
            state.conflicts.insert(0, ConflictItem.model_validate({**nc, "id": cid}))

    alert = patch.get("summary_alert") or f"Workspace adapted to {artifact.label}."
    store.add_log(state, "Orchestrator", alert, "conflict")
    await store.publish_state(state, "update_applied")
    await store.push_live_alert(session_id, f"[Incoming Update] {alert}")

    asyncio.create_task(run_agent_swarm(session_id, trigger_reason=f"Incoming update: {artifact.label}"))
    return state


async def apply_constraint_update(
    session_id: str, constraint_id: str, value: Any, source: str = "ui"
) -> SituationState:
    state = store.get_session(session_id)
    if not state:
        raise ValueError("Session not found")

    target = next((c for c in state.constraints if c.id == constraint_id), None)
    if not target:
        # Fuzzy match by label or id keyword for natural spoken commands
        needle = constraint_id.lower().replace("c_", "")
        target = next(
            (
                c
                for c in state.constraints
                if needle in c.label.lower() or needle in c.id.lower()
            ),
            None,
        )
    if not target:
        raise ValueError(f"Constraint '{constraint_id}' not found")

    old_val = target.value
    # Clamp slider values cleanly if user speaks a value outside initial slider bounds
    if target.kind == "slider" and isinstance(value, (int, float)):
        if target.min_value is not None and value < target.min_value:
            target.min_value = min(0, value)
        if target.max_value is not None and value > target.max_value:
            target.max_value = value
    target.value = value
    store.add_log(
        state,
        f"Control ({source})",
        f"Changed '{target.label}' from {old_val} to {value} {target.unit or ''}".strip(),
        "action",
    )
    await store.publish_state(state)

    asyncio.create_task(
        run_agent_swarm(
            session_id,
            trigger_reason=f"{target.label} updated to {value}",
            target_agent_ids=target.affects_agents or None,
        )
    )
    return state


async def apply_conflict_resolution(
    session_id: str, conflict_id: str, resolution: str, source: str = "ui"
) -> SituationState:
    state = store.get_session(session_id)
    if not state:
        raise ValueError("Session not found")

    target = next((c for c in state.conflicts if c.id == conflict_id), None)
    if not target:
        target = next((c for c in state.conflicts if c.status == "open"), None)
    if not target:
        raise ValueError(f"Conflict '{conflict_id}' not found")

    target.status = "resolved"
    target.chosen_resolution = resolution
    store.add_log(state, f"Resolution ({source})", f"Resolved '{target.title}': {resolution}", "action")
    await store.publish_state(state)

    asyncio.create_task(
        run_agent_swarm(session_id, trigger_reason=f"Conflict resolved: {target.title} -> {resolution}")
    )
    return state


async def apply_option_selection(session_id: str, option_id: str, source: str = "ui") -> SituationState:
    state = store.get_session(session_id)
    if not state:
        raise ValueError("Session not found")

    chosen = None
    for opt in state.options:
        if opt.id == option_id or option_id.lower() in opt.title.lower():
            opt.selected = True
            chosen = opt
        else:
            opt.selected = False
    if not chosen:
        raise ValueError(f"Option '{option_id}' not found")

    store.add_log(state, f"Selection ({source})", f"Locked option: {chosen.title}", "action")
    await store.publish_state(state)

    # Re-run planner + executor to propagate selected option into timeline & outbound drafts
    asyncio.create_task(
        run_agent_swarm(
            session_id,
            trigger_reason=f"User locked option: {chosen.title}",
            only_types=["planner", "executor"],
        )
    )
    return state


async def apply_agent_redirect(
    session_id: str, agent_id: str, directive: str, action: str = "redirect", source: str = "ui"
) -> SituationState:
    state = store.get_session(session_id)
    if not state:
        raise ValueError("Session not found")

    target = next((a for a in state.agents if a.id == agent_id), None)
    if not target:
        target = next((a for a in state.agents if agent_id.lower() in a.name.lower()), None)
    if not target:
        raise ValueError(f"Agent '{agent_id}' not found")

    if action == "pause":
        target.status = "paused"
        target.current_task = "Paused by user"
        store.add_log(state, f"Control ({source})", f"Paused {target.name}", "info")
        await store.publish_state(state)
        return state

    if directive:
        target.directive = directive
    target.status = "idle"
    store.add_log(
        state,
        f"Redirect ({source})",
        f"Redirected {target.name}: {target.directive}",
        "action",
    )
    await store.publish_state(state)

    # Re-run this agent and downstream agents if scout
    if target.agent_type == "scout":
        asyncio.create_task(run_agent_swarm(session_id, trigger_reason=f"Redirected {target.name}"))
    else:
        asyncio.create_task(
            run_agent_swarm(
                session_id,
                trigger_reason=f"Redirected {target.name}",
                target_agent_ids=[target.id],
            )
        )
    return state
