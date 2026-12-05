"""Chess-style AI Move Evaluator & Event Strategy Engine for MorphDeck."""

from __future__ import annotations

import asyncio
import json
import logging
import re
import uuid
from typing import Any, Dict, List, Literal, Optional

from google.genai import types
from pydantic import BaseModel, Field

from backend.config import get_settings
from backend.executor import execute_action
from backend.models import ActionDispatchItem, ActionDispatchRequest, utc_now_iso
from backend.orchestrator import _extract_json, _generate_with_fallback, _get_client
from backend.store import store

logger = logging.getLogger("morphdeck.strategy")


class VenueOption(BaseModel):
    id: str
    name: str
    neighborhood: str
    cost: int
    capacity: int
    closes_at_min: int  # minutes from midnight, e.g. 22*60 = 1320 (10:00 PM)
    closes_label: str
    has_projector: bool = True
    halal_friendly: bool = True
    booking_status: Literal["proposed", "confirmed"] = "proposed"
    notes: str = ""
    uncertainty: str = ""


class TimelineSlot(BaseModel):
    id: str
    title: str
    start_min: int  # minutes from midnight, e.g. 17*60 = 1020 (5:00 PM)
    duration_min: int
    owner: str
    kind: Literal["logistics", "food", "keynote", "demos", "wrap"] = "logistics"
    note: str = ""


class TacticalCard(BaseModel):
    id: str
    title: str
    cost: int = 0
    effect_kind: str = "custom"  # add_capacity | earlier_speaker | extend_close | swap_keynote_demos | add_budget | custom
    effect_value: int = 0
    description: str = ""
    uncertainty: str = ""
    generated_by_ai: bool = False


class PlanSnapshot(BaseModel):
    event_title: str
    budget: int
    attendees: int
    speaker_name: str
    speaker_arrival_min: int  # e.g. 19*60 + 45 = 1185 (7:45 PM)
    selected_venue_id: str
    venues: List[VenueOption]
    timeline: List[TimelineSlot]
    plan_status: Literal["proposed", "confirmed", "published"] = "proposed"
    outgoing_subject: str
    outgoing_message: str
    active_disruptions: List[str] = Field(default_factory=list)
    extra_costs: int = 0
    applied_cards: List[str] = Field(default_factory=list)


class MoveEvaluation(BaseModel):
    grade: Literal["Excellent", "Good", "Inaccuracy", "Mistake", "Blunder"]
    symbol: Literal["!!", "!", "?!", "?", "??"]
    actor: Literal["user", "ai"] = "user"
    move_summary: str
    explanation: str
    consequence: str
    better_alternative: Optional[str] = None
    tradeoff: str
    uncertainty: str
    changed_fields: List[str] = Field(default_factory=list)


class EvaluateMoveRequest(BaseModel):
    actor: Literal["user", "ai"] = "user"
    move_summary: str
    before: PlanSnapshot
    after: PlanSnapshot


class SuggestMoveRequest(BaseModel):
    current: PlanSnapshot


class PublishPlanRequest(BaseModel):
    snapshot: PlanSnapshot
    webhook_url: Optional[str] = None


class CustomMissionRequest(BaseModel):
    raw_text: str
    goal: str = ""


class InventCardRequest(BaseModel):
    current: PlanSnapshot
    existing_card_titles: List[str] = Field(default_factory=list)


def _fmt_time(minutes: int) -> str:
    h24 = (minutes // 60) % 24
    m = minutes % 60
    suffix = "AM" if h24 < 12 else "PM"
    h12 = h24 % 12 or 12
    return f"{h12}:{m:02d} {suffix}"


def _audit_plan(plan: PlanSnapshot) -> Dict[str, Any]:
    """Deterministic constraint audit so grades are grounded in real facts, never hallucinated."""
    venue = next((v for v in plan.venues if v.id == plan.selected_venue_id), plan.venues[0])
    keynote = next((s for s in plan.timeline if s.kind == "keynote"), None)
    last_end = max((s.start_min + s.duration_min for s in plan.timeline), default=1200)

    issues: List[Dict[str, Any]] = []
    if venue.capacity < plan.attendees:
        shortfall = plan.attendees - venue.capacity
        issues.append(
            {
                "severity": "critical",
                "code": "capacity",
                "msg": f"{venue.name} seats {venue.capacity}, but {plan.attendees} people are attending ({shortfall} short).",
            }
        )
    total_cost = venue.cost + plan.extra_costs
    if total_cost > plan.budget:
        over = total_cost - plan.budget
        issues.append(
            {
                "severity": "critical",
                "code": "budget",
                "msg": f"Total cost S${total_cost:,} (venue S${venue.cost:,} + S${plan.extra_costs:,} cards) exceeds S${plan.budget:,} budget by S${over:,}.",
            }
        )
    if keynote and keynote.start_min < plan.speaker_arrival_min:
        late_by = plan.speaker_arrival_min - keynote.start_min
        issues.append(
            {
                "severity": "critical",
                "code": "speaker_timing",
                "msg": f"Keynote starts at {_fmt_time(keynote.start_min)}, but {plan.speaker_name} does not arrive until {_fmt_time(plan.speaker_arrival_min)} ({late_by} min late).",
            }
        )
    if last_end > venue.closes_at_min:
        over_min = last_end - venue.closes_at_min
        issues.append(
            {
                "severity": "major",
                "code": "closing_time",
                "msg": f"Schedule ends at {_fmt_time(last_end)}, which is {over_min} min past {venue.name}'s {_fmt_time(venue.closes_at_min)} close.",
            }
        )
    if not venue.has_projector:
        issues.append(
            {
                "severity": "major",
                "code": "av",
                "msg": f"{venue.name} lacks a built-in projector (required for lightning demos).",
            }
        )
    # Check schedule overlaps
    sorted_slots = sorted(plan.timeline, key=lambda s: s.start_min)
    for i in range(len(sorted_slots) - 1):
        a, b = sorted_slots[i], sorted_slots[i + 1]
        if a.start_min + a.duration_min > b.start_min:
            overlap_min = (a.start_min + a.duration_min) - b.start_min
            issues.append(
                {
                    "severity": "major",
                    "code": "overlap",
                    "msg": f"'{a.title}' overlaps '{b.title}' by {overlap_min} min.",
                }
            )
    return {
        "venue": venue,
        "issues": issues,
        "critical_count": sum(1 for i in issues if i["severity"] == "critical"),
        "major_count": sum(1 for i in issues if i["severity"] == "major"),
        "last_end": last_end,
        "headroom_budget": plan.budget - (venue.cost + plan.extra_costs),
        "headroom_seats": venue.capacity - plan.attendees,
    }


def _diff_fields(before: PlanSnapshot, after: PlanSnapshot) -> List[str]:
    changed: List[str] = []
    if before.selected_venue_id != after.selected_venue_id:
        changed.append("venue")
    if before.budget != after.budget:
        changed.append("budget")
    if before.attendees != after.attendees:
        changed.append("attendees")
    if before.speaker_arrival_min != after.speaker_arrival_min:
        changed.append("speaker_arrival")
    if [s.model_dump() for s in before.timeline] != [s.model_dump() for s in after.timeline]:
        changed.append("timeline")
    if before.outgoing_message != after.outgoing_message:
        changed.append("message")
    return changed


def _deterministic_grade(before_audit: Dict[str, Any], after_audit: Dict[str, Any]) -> tuple[str, str]:
    """Grade the move itself based on how it changed constraints (not unrelated pre-existing problems)."""
    b_crit, a_crit = before_audit["critical_count"], after_audit["critical_count"]
    b_maj, a_maj = before_audit["major_count"], after_audit["major_count"]

    if a_crit > b_crit:
        return "Blunder", "??"
    if a_maj > b_maj and a_crit >= b_crit:
        return "Mistake", "?"
    if a_crit < b_crit:
        # Fixing a critical clash is Excellent if it introduces no new major clash, else Good
        return ("Excellent", "!!") if a_maj <= b_maj else ("Good", "!")
    if a_maj < b_maj:
        return "Good", "!"
    # Same number of critical/major issues: check if speaker timing got closer or farther
    b_codes = {i["code"] for i in before_audit["issues"]}
    a_codes = {i["code"] for i in after_audit["issues"]}
    if "speaker_timing" in a_codes and "speaker_timing" in b_codes:
        return "Inaccuracy", "?!"
    return "Good", "!"


async def evaluate_move(req: EvaluateMoveRequest) -> MoveEvaluation:
    """Grade a user or AI move chess-style using real constraint audits + Gemini Flash reasoning."""
    b_audit = _audit_plan(req.before)
    a_audit = _audit_plan(req.after)
    changed = _diff_fields(req.before, req.after)
    det_grade, det_symbol = _deterministic_grade(b_audit, a_audit)

    venue = a_audit["venue"]
    settings = get_settings()

    # Fallback deterministic explanation if Gemini is unavailable
    def _fallback() -> MoveEvaluation:
        if a_audit["issues"]:
            top = a_audit["issues"][0]["msg"]
            expl = f"{det_grade}: {top}"
        else:
            expl = (
                f"{det_grade}: All hard constraints are satisfied — {venue.name} seats {venue.capacity} "
                f"for {req.after.attendees} guests at S${venue.cost:,} (S${a_audit['headroom_budget']:,} under budget)."
            )
        return MoveEvaluation(
            grade=det_grade,  # type: ignore[arg-type]
            symbol=det_symbol,  # type: ignore[arg-type]
            actor=req.actor,
            move_summary=req.move_summary,
            explanation=expl,
            consequence=f"Cost S${venue.cost:,} / S${req.after.budget:,} • Capacity {req.after.attendees}/{venue.capacity} • Ends {_fmt_time(a_audit['last_end'])}.",
            better_alternative=(
                "Resolve the remaining hard clash (venue capacity, budget, or keynote timing) before publishing."
                if a_audit["issues"]
                else None
            ),
            tradeoff="Balancing venue headroom, cost buffer, and attendee schedule flow.",
            uncertainty=venue.uncertainty or "Venue Saturday availability and caterer cutoff are unconfirmed until contacted.",
            changed_fields=changed,
        )

    if not settings.gemini_api_key:
        return _fallback()

    prompt = f"""You are a restrained, honest chess-style strategy analyst evaluating a move in an event recovery plan.
NEVER invent confidence. NEVER call a reasonable preference a Blunder — reserve Blunder strictly for breaking hard constraints (capacity shortfall, over budget, speaker arriving after keynote starts).

ACTOR: {req.actor.upper()}
MOVE MADE: {req.move_summary}
CHANGED FIELDS: {changed}

BEFORE AUDIT:
- Critical issues: {[i['msg'] for i in b_audit['issues'] if i['severity'] == 'critical']}
- Major issues: {[i['msg'] for i in b_audit['issues'] if i['severity'] == 'major']}

AFTER AUDIT (GROUND TRUTH):
- Selected venue: {venue.name} ({venue.neighborhood}), Cost S${venue.cost:,}, Capacity {venue.capacity}, Closes {venue.closes_label}, Projector={venue.has_projector}
- Budget: S${req.after.budget:,} | Attendees: {req.after.attendees} | Speaker arrival: {_fmt_time(req.after.speaker_arrival_min)}
- Schedule ends: {_fmt_time(a_audit['last_end'])}
- Remaining critical issues: {[i['msg'] for i in a_audit['issues'] if i['severity'] == 'critical']}
- Remaining major issues: {[i['msg'] for i in a_audit['issues'] if i['severity'] == 'major']}
- Available venues: {[(v.name, f'S${v.cost}', f'{v.capacity} seats', f'closes {v.closes_label}') for v in req.after.venues]}
- Baseline deterministic grade: {det_grade} ({det_symbol})

Return ONLY valid JSON:
{{
  "grade": "{det_grade}",
  "symbol": "{det_symbol}",
  "explanation": "1 crisp sentence grounded in actual numbers (e.g. 'Blunder: TREhaus seats 40, but 60 people are attending.')",
  "consequence": "1 concise sentence on concrete effect on cost, capacity, timing, or outgoing messages",
  "better_alternative": "1 concrete better move if grade is Inaccuracy/Mistake/Blunder, else null",
  "tradeoff": "1 short honest tradeoff of this plan",
  "uncertainty": "1 short honest note on what is still unverified (e.g. venue availability or caterer confirmation)"
}}"""

    try:
        client = _get_client()

        def _call() -> str:
            resp = _generate_with_fallback(
                client,
                settings.gemini_flash_model,
                prompt,
                types.GenerateContentConfig(response_mime_type="application/json", temperature=0.15),
            )
            return resp.text or "{}"

        data = _extract_json(await asyncio.to_thread(_call))
        grade = data.get("grade") if data.get("grade") in ("Excellent", "Good", "Inaccuracy", "Mistake", "Blunder") else det_grade
        sym_map = {"Excellent": "!!", "Good": "!", "Inaccuracy": "?!", "Mistake": "?", "Blunder": "??"}
        return MoveEvaluation(
            grade=grade,  # type: ignore[arg-type]
            symbol=sym_map[grade],  # type: ignore[arg-type]
            actor=req.actor,
            move_summary=req.move_summary,
            explanation=str(data.get("explanation") or _fallback().explanation),
            consequence=str(data.get("consequence") or _fallback().consequence),
            better_alternative=data.get("better_alternative"),
            tradeoff=str(data.get("tradeoff") or "Balances cost headroom against venue flexibility."),
            uncertainty=str(data.get("uncertainty") or venue.uncertainty or "External venue availability is not yet confirmed."),
            changed_fields=changed,
        )
    except Exception as exc:
        logger.warning("Gemini move evaluation fell back to deterministic audit: %s", exc)
        return _fallback()


async def suggest_ai_move(req: SuggestMoveRequest) -> Dict[str, Any]:
    """Generate a concrete AI-recommended move AND evaluate it honestly with the same chess grader."""
    cur = req.current
    audit = _audit_plan(cur)
    after = cur.model_copy(deep=True)
    move_summary = "Optimize schedule buffer and confirm venue fit"

    # Pick the single highest-impact fix cleanly
    codes = {i["code"] for i in audit["issues"]}
    if "capacity" in codes or "budget" in codes or "closing_time" in codes or "av" in codes:
        # Find best fitting venue
        viable = [
            v
            for v in after.venues
            if v.capacity >= after.attendees
            and v.cost <= after.budget
            and v.has_projector
            and v.closes_at_min >= audit["last_end"]
        ]
        if not viable:
            viable = [v for v in after.venues if v.capacity >= after.attendees and v.cost <= after.budget]
        if viable:
            best = sorted(viable, key=lambda v: (v.cost, -v.capacity))[0]
            after.selected_venue_id = best.id
            move_summary = f"AI Suggestion: Switch venue to {best.name} (S${best.cost:,}, {best.capacity} seats)"
    elif "speaker_timing" in codes:
        # Swap keynote after speaker arrival and move demos earlier
        keynote = next((s for s in after.timeline if s.kind == "keynote"), None)
        demos = next((s for s in after.timeline if s.kind == "demos"), None)
        if keynote and demos:
            old_k = keynote.start_min
            keynote.start_min = max(after.speaker_arrival_min, 1185)  # 7:45 PM+
            demos.start_min = old_k
            after.timeline.sort(key=lambda s: s.start_min)
            move_summary = f"AI Suggestion: Swap Lightning Demos to {_fmt_time(demos.start_min)} and move Keynote to {_fmt_time(keynote.start_min)}"
    else:
        # Already clean — suggest tightening wrap-up buffer
        wrap = next((s for s in after.timeline if s.kind == "wrap"), None)
        if wrap:
            wrap.duration_min = max(30, wrap.duration_min - 15)
            move_summary = "AI Suggestion: Trim Q&A wrap-up by 15 min to add teardown buffer"

    # Update outgoing message preview to reflect the proposed change
    sel_v = next((v for v in after.venues if v.id == after.selected_venue_id), after.venues[0])
    keynote = next((s for s in after.timeline if s.kind == "keynote"), None)
    after.outgoing_subject = f"Updated Venue & Schedule: {after.event_title} ({sel_v.name})"
    after.outgoing_message = (
        f"Hi everyone — due to the Block B pipe repair, {after.event_title} has moved to "
        f"{sel_v.name} ({sel_v.neighborhood}, seats {sel_v.capacity}). "
        f"Doors open at {_fmt_time(after.timeline[0].start_min)} with Halal buffet & networking, "
        f"and {after.speaker_name}'s keynote is now set for {_fmt_time(keynote.start_min) if keynote else '7:45 PM'}. "
        f"See you Saturday!"
    )

    evaluation = await evaluate_move(
        EvaluateMoveRequest(actor="ai", move_summary=move_summary, before=cur, after=after)
    )
    return {
        "move_summary": move_summary,
        "proposed": after.model_dump(),
        "evaluation": evaluation.model_dump(),
    }


async def publish_strategy_plan(req: PublishPlanRequest, base_url: str) -> Dict[str, Any]:
    """Publish a real live Cloud Run /brief/{id} page + .ics invite + optional webhook via existing executor."""
    snap = req.snapshot
    venue = next((v for v in snap.venues if v.id == snap.selected_venue_id), snap.venues[0])
    start_slot = min(snap.timeline, key=lambda s: s.start_min)
    end_min = max(s.start_min + s.duration_min for s in snap.timeline)

    def _to_iso(m: int) -> str:
        return f"2026-12-12T{(m // 60):02d}:{(m % 60):02d}:00+08:00"

    # Create/reuse a clean Firestore session to publish via existing real executor
    session = store.create_session()
    session.title = snap.event_title
    session.objective = f"{snap.attendees} attendees • Budget S${snap.budget:,} • Venue: {venue.name}"
    session.actions = [
        ActionDispatchItem(
            id="act_publish",
            title="Publish Attendee Update & Live Event Brief",
            channel="webhook" if req.webhook_url else "brief",
            recipient="All Confirmed Attendees & Committee",
            subject=snap.outgoing_subject,
            body=snap.outgoing_message,
            calendar_start_iso=_to_iso(start_slot.start_min),
            calendar_end_iso=_to_iso(end_min),
            calendar_location=f"{venue.name}, {venue.neighborhood}, Singapore",
        )
    ]
    from backend.models import DependencyStep, OptionItem

    session.options = [
        OptionItem(
            id=venue.id,
            title=venue.name,
            subtitle=venue.neighborhood,
            metrics={
                "Cost": f"S${venue.cost:,}",
                "Capacity": f"{venue.capacity} seats",
                "Closes": venue.closes_label,
            },
            selected=True,
        )
    ]
    session.sequence = [
        DependencyStep(
            id=s.id,
            time_or_order=_fmt_time(s.start_min),
            title=s.title,
            owner=s.owner,
            status="ready",
            note=f"{s.duration_min} min — {s.note}".strip(" —"),
        )
        for s in sorted(snap.timeline, key=lambda x: x.start_min)
    ]
    store.save_session(session)

    result = await execute_action(
        session.session_id,
        ActionDispatchRequest(
            action_id="act_publish",
            subject=snap.outgoing_subject,
            body=snap.outgoing_message,
            webhook_url=req.webhook_url,
        ),
        base_url,
    )
    return result.model_dump()


async def generate_custom_mission(req: CustomMissionRequest) -> Dict[str, Any]:
    """Use Gemini Flash to turn any raw messy text into a playable 2D level + bespoke Tactical Cards."""
    settings = get_settings()
    client = _get_client()

    prompt = f"""You are MorphDeck's 2D Crisis-Ops Level Designer.
Turn the user's messy real-world event/crisis text into a playable 2D event simulation level with 3-4 venues, a 5-slot evening timeline (between 1020=5:00 PM and 1350=10:30 PM), at least 2 realistic initial clashes to solve, and 3 bespoke Tactical Action Cards.

RAW CHAOS:
{req.raw_text}

GOAL:
{req.goal or "Recover the event cleanly within budget, capacity, and timing constraints."}

Return ONLY valid JSON:
{{
  "snapshot": {{
    "event_title": "Short memorable event title",
    "budget": 2000,
    "attendees": 65,
    "speaker_name": "Key speaker or VIP name",
    "speaker_arrival_min": 1170,
    "selected_venue_id": "v_1",
    "venues": [
      {{
        "id": "v_1", "name": "Initial flawed venue", "neighborhood": "Central",
        "cost": 1400, "capacity": 45, "closes_at_min": 1290, "closes_label": "9:30 PM",
        "has_projector": true, "halal_friendly": true, "booking_status": "proposed",
        "notes": "Too small for attendees", "uncertainty": "Availability unconfirmed"
      }},
      {{
        "id": "v_2", "name": "Balanced alternative", "neighborhood": "Downtown",
        "cost": 1650, "capacity": 80, "closes_at_min": 1320, "closes_label": "10:00 PM",
        "has_projector": true, "halal_friendly": true, "booking_status": "proposed",
        "notes": "Fits all guests under budget", "uncertainty": "AV setup unconfirmed"
      }},
      {{
        "id": "v_3", "name": "Premium venue", "neighborhood": "Marina",
        "cost": 2300, "capacity": 100, "closes_at_min": 1350, "closes_label": "10:30 PM",
        "has_projector": true, "halal_friendly": true, "booking_status": "proposed",
        "notes": "Over budget unless budget raised", "uncertainty": "Requires deposit"
      }}
    ],
    "timeline": [
      {{"id": "t_1", "title": "Doors & Registration", "start_min": 1020, "duration_min": 30, "owner": "Ops", "kind": "logistics", "note": "Check-in"}},
      {{"id": "t_2", "title": "Food & Networking", "start_min": 1050, "duration_min": 30, "owner": "Catering", "kind": "food", "note": "Refreshments"}},
      {{"id": "t_3", "title": "Main Keynote", "start_min": 1080, "duration_min": 60, "owner": "Host", "kind": "keynote", "note": "Starts before speaker arrives!"}},
      {{"id": "t_4", "title": "Demos / Workshop", "start_min": 1140, "duration_min": 75, "owner": "Lead", "kind": "demos", "note": "Main session"}},
      {{"id": "t_5", "title": "Q&A & Wrap-up", "start_min": 1215, "duration_min": 45, "owner": "Team", "kind": "wrap", "note": "Closing"}}
    ],
    "plan_status": "proposed",
    "outgoing_subject": "Updated Plan",
    "outgoing_message": "Updated venue and schedule details.",
    "active_disruptions": ["Generated from custom intel"],
    "extra_costs": 0,
    "applied_cards": []
  }},
  "cards": [
    {{
      "id": "card_1",
      "title": "Rent Extra Seating (+20)",
      "cost": 250,
      "effect_kind": "add_capacity",
      "effect_value": 20,
      "description": "Adds 20 folding chairs to current venue.",
      "uncertainty": "Tighter floor aisles.",
      "generated_by_ai": true
    }},
    {{
      "id": "card_2",
      "title": "Express VIP Transfer (-45m)",
      "cost": 120,
      "effect_kind": "earlier_speaker",
      "effect_value": 45,
      "description": "Private car speeds up speaker arrival by 45 min.",
      "uncertainty": "Dependent on flight landing on time.",
      "generated_by_ai": true
    }},
    {{
      "id": "card_3",
      "title": "Negotiate Late Close (+60m)",
      "cost": 180,
      "effect_kind": "extend_close",
      "effect_value": 60,
      "description": "Extends venue closing time by 1 hour.",
      "uncertainty": "Requires venue manager approval.",
      "generated_by_ai": true
    }}
  ]
}}
Use effect_kind strictly from: add_capacity, earlier_speaker, extend_close, swap_keynote_demos, add_budget."""

    def _call() -> str:
        resp = _generate_with_fallback(
            client,
            settings.gemini_flash_model,
            prompt,
            types.GenerateContentConfig(response_mime_type="application/json", temperature=0.3),
        )
        return resp.text or "{}"

    raw = _extract_json(await asyncio.to_thread(_call))
    snap = PlanSnapshot.model_validate(raw["snapshot"])
    cards = [TacticalCard.model_validate({**c, "generated_by_ai": True}) for c in raw.get("cards", [])]
    return {"snapshot": snap.model_dump(), "cards": [c.model_dump() for c in cards]}


async def invent_tactical_card(req: InventCardRequest) -> Dict[str, Any]:
    """Ask Gemini Flash to invent a fresh, realistic playable Tactical Card for the current crisis."""
    audit = _audit_plan(req.current)
    settings = get_settings()
    client = _get_client()

    prompt = f"""You are a creative strategy game designer inventing ONE fresh, realistic playable Tactical Action Card to help the player solve their current event crisis.

CURRENT EVENT: {req.current.event_title}
BUDGET: S${req.current.budget} (currently spending S${audit['venue'].cost + req.current.extra_costs})
ATTENDEES: {req.current.attendees} (venue seats {audit['venue'].capacity})
SPEAKER ARRIVAL: {_fmt_time(req.current.speaker_arrival_min)}
UNRESOLVED ISSUES: {[i['msg'] for i in audit['issues']]}
ALREADY IN HAND (do NOT duplicate): {req.existing_card_titles}

Return ONLY valid JSON for ONE new TacticalCard:
{{
  "id": "card_ai_{uuid.uuid4().hex[:6]}",
  "title": "Punchy 3-5 word card title",
  "cost": 150,
  "effect_kind": "add_capacity",
  "effect_value": 25,
  "description": "1 crisp sentence explaining what playing this card does",
  "uncertainty": "1 honest real-world caveat",
  "generated_by_ai": true
}}
Rules:
- effect_kind MUST be one of: add_capacity (effect_value = extra seats, e.g. 20), earlier_speaker (effect_value = minutes earlier, e.g. 45), extend_close (effect_value = extra minutes, e.g. 60), swap_keynote_demos (effect_value = 0), add_budget (effect_value = extra SGD sponsor/grant, e.g. 400, with cost = 0).
- Pick the effect_kind that directly helps solve one of the UNRESOLVED ISSUES!"""

    def _call() -> str:
        resp = _generate_with_fallback(
            client,
            settings.gemini_flash_model,
            prompt,
            types.GenerateContentConfig(response_mime_type="application/json", temperature=0.5),
        )
        return resp.text or "{}"

    raw = _extract_json(await asyncio.to_thread(_call))
    raw["id"] = raw.get("id") or f"card_ai_{uuid.uuid4().hex[:6]}"
    raw["generated_by_ai"] = True
    card = TacticalCard.model_validate(raw)
    return card.model_dump()


class IngeniousIdeaRequest(BaseModel):
    problem_kind: Literal["seating", "speaker", "curfew"]
    snapshot: PlanSnapshot


async def generate_ingenious_idea(req: IngeniousIdeaRequest) -> Dict[str, Any]:
    """Ask Gemini Flash for a genuinely inventive, out-of-the-box 'Brilliant !!' idea nobody would normally think of."""
    audit = _audit_plan(req.snapshot)
    venue = audit["venue"]
    settings = get_settings()

    fallbacks = {
        "seating": {
            "title": "Co-Host Swap with NUS Enterprise / Block71",
            "cost_delta": -venue.cost,
            "summary": "Offer a local university tech incubator co-branding on the event poster in exchange for their 80-seat auditorium at S$0.",
            "why_brilliant": "Brilliant (!!): Solves the 20-seat shortage AND saves S$1,350+ in budget — freeing funds for better food or livestream gear.",
            "tradeoff": "You share event branding and need a 15-minute approval call with the incubator manager.",
            "uncertainty": "Subject to same-week space availability at partner incubator.",
            "guest_note": "Bonus: we partnered with an innovation hub for an 80-seat auditorium so everyone fits together with zero extra ticket cost!",
        },
        "speaker": {
            "title": "Live 'Taxi AMA' Warm-Up from Changi",
            "cost_delta": 0,
            "summary": "Put Student Demos at 6:00 PM, then beam Dr. Priya onto the big screen at 7:20 PM for a candid 15-min 'Ask Me Anything from the Taxi' before she walks on stage live at 7:45 PM.",
            "why_brilliant": "Brilliant (!!): Turns a stressful flight delay into the most memorable, high-energy moment of the night at S$0 extra cost.",
            "tradeoff": "Needs a reliable 5G phone hotspot and a 2-minute audio check before she gets in the cab.",
            "uncertainty": "Mobile signal could briefly dip in expressway tunnels.",
            "guest_note": "Special twist: catch Dr. Priya's live 'Taxi AMA' from Changi at 7:20 PM right before her 7:45 PM keynote walk-in!",
        },
        "curfew": {
            "title": "After-Hours Builders Circle at the Café Downstairs",
            "cost_delta": 0,
            "summary": "Wrap formal slides at 9:10 PM so venue teardown beats the 9:30 PM curfew, and invite anyone who wants deeper Q&A to a casual builders circle at the 24-hour café downstairs.",
            "why_brilliant": "Brilliant (!!): Eliminates overtime penalties (S$0) while giving die-hard attendees an even more relaxed way to talk with Dr. Priya.",
            "tradeoff": "Less structured than a mic'd auditorium Q&A, and late attendees buy their own drinks.",
            "uncertainty": "Café seating for 20+ people isn't reserved in advance.",
            "guest_note": "After formal wrap-up at 9:15 PM, join us downstairs for an informal After-Hours Builders Circle!",
        },
    }

    if not settings.gemini_api_key:
        return fallbacks[req.problem_kind]

    prompt = f"""You are a practical, experienced Singapore event producer. Suggest ONE clever, realistic, genuinely practical real-world solution to the current event problem that most first-time student organisers overlook.

EVENT: {req.snapshot.event_title}
PROBLEM TYPE: {req.problem_kind}
HARD CONSTRAINTS TO SOLVE:
- Attendees: {req.snapshot.attendees}
- Budget: S${req.snapshot.budget:,} (currently spending S${venue.cost + req.snapshot.extra_costs:,})
- Current Venue: {venue.name} ({venue.neighborhood}, seats {venue.capacity}, closes {venue.closes_label})
- Speaker: {req.snapshot.speaker_name} arrives at {_fmt_time(req.snapshot.speaker_arrival_min)}

STRICT REALISM RULES:
- MUST physically solve the exact broken constraint:
  - If problem_kind == 'seating': must explain where all {req.snapshot.attendees} people physically sit (e.g., co-hosting with a university incubator/tech company office for a free 80+ seat auditorium, or converting a sponsor's unused Saturday seminar room).
  - If problem_kind == 'speaker': must eliminate dead air at the scheduled keynote time (e.g., swapping student demos earlier + a 10-min live video Q&A from the taxi before she walks on stage).
  - If problem_kind == 'curfew': must finish formal room usage before {venue.closes_label} without paying overtime (e.g., moving informal Q&A to a nearby café/atrium).
- ABSOLUTELY NO gimmicks: NO treasure hunts, NO RFID, NO AR/VR, NO boba cups, NO roulette, NO scavenger hunts, NO custom apps.

Return ONLY valid JSON:
{{
  "title": "Clear 4-7 word name for the practical strategy",
  "cost_delta": 0,
  "resulting_capacity": {max(req.snapshot.attendees + 20, 80)},
  "summary": "1-2 plain-English sentences explaining the exact practical mechanism and how it solves the constraint",
  "why_brilliant": "1 sentence starting with 'Brilliant (!!):' explaining why this beats the two standard options on cost or experience",
  "tradeoff": "1 honest short tradeoff",
  "uncertainty": "1 honest real-world uncertainty",
  "guest_note": "1 clear sentence to add to the guest announcement message"
}}"""

    banned_gimmicks = ("treasure hunt", "rfid", "boba", "roulette", "scavenger", " ar ", "virtual reality", "gamif")

    try:
        client = _get_client()

        def _call() -> str:
            resp = _generate_with_fallback(
                client,
                settings.gemini_flash_model,
                prompt,
                types.GenerateContentConfig(response_mime_type="application/json", temperature=0.25),
            )
            return resp.text or "{}"

        data = _extract_json(await asyncio.to_thread(_call))
        fb = fallbacks[req.problem_kind]
        combined_text = f"{data.get('title', '')} {data.get('summary', '')}".lower()

        # Verification Gate: reject gimmicks or ideas that fail physical capacity/budget checks
        if any(bad in combined_text for bad in banned_gimmicks):
            logger.warning("Rejected gimmick AI idea: %s", data.get("title"))
            return fb

        cost_delta = int(data.get("cost_delta") or 0)
        new_total_cost = max(0, venue.cost + req.snapshot.extra_costs + cost_delta)
        res_cap = int(data.get("resulting_capacity") or venue.capacity)
        if req.problem_kind == "seating" and (res_cap < req.snapshot.attendees or new_total_cost > req.snapshot.budget):
            logger.warning("Rejected unfeasible seating idea (cap=%s, cost=%s)", res_cap, new_total_cost)
            return fb
        if new_total_cost > req.snapshot.budget:
            logger.warning("Rejected over-budget idea (cost=%s > %s)", new_total_cost, req.snapshot.budget)
            return fb

        return {
            "title": str(data.get("title") or fb["title"]),
            "cost_delta": cost_delta,
            "summary": str(data.get("summary") or fb["summary"]),
            "why_brilliant": str(data.get("why_brilliant") or fb["why_brilliant"]),
            "tradeoff": str(data.get("tradeoff") or fb["tradeoff"]),
            "uncertainty": str(data.get("uncertainty") or fb["uncertainty"]),
            "guest_note": str(data.get("guest_note") or fb["guest_note"]),
        }
    except Exception as exc:
        logger.warning("Ingenious idea fell back: %s", exc)
        return fallbacks[req.problem_kind]


class CustomIdeaRequest(BaseModel):
    problem_kind: Literal["seating", "speaker", "curfew"]
    idea_text: str
    snapshot: PlanSnapshot


async def evaluate_custom_idea(req: CustomIdeaRequest) -> Dict[str, Any]:
    """Honestly evaluate ANY user-typed or AI-suggested custom idea with real constraint guardrails."""
    audit = _audit_plan(req.snapshot)
    venue = audit["venue"]
    settings = get_settings()

    prompt = f"""You are a candid, grounded event-planning analyst grading a proposed move in a chess-style review.
Be honest and skeptical: do NOT flatter weak or unworkable ideas, and do NOT call a genuinely reasonable idea a Blunder. Flag real-world uncertainty clearly.

EVENT: {req.snapshot.event_title}
CURRENT PROBLEM: {req.problem_kind}
HARD CONSTRAINTS:
- Attendees: {req.snapshot.attendees}
- Budget: S${req.snapshot.budget:,} (currently spending S${venue.cost + req.snapshot.extra_costs:,})
- Current Venue: {venue.name} ({venue.neighborhood}, seats {venue.capacity}, closes {venue.closes_label})
- Speaker: {req.snapshot.speaker_name} arrives at {_fmt_time(req.snapshot.speaker_arrival_min)}

PROPOSED IDEA TO EVALUATE:
"{req.idea_text}"

Return ONLY valid JSON:
{{
  "grade": "Excellent | Good | Inaccuracy | Mistake | Blunder",
  "symbol": "!! | ! | ?! | ? | ??",
  "solves_problem": true,
  "cost_delta": 0,
  "one_line": "Short 1-sentence verdict (e.g. 'Good — borrowing a free campus hall fits all 60 guests if approved in time.')",
  "why_text": "1 sentence starting with 'Why it is a [Grade]:' grounded in actual seats, cost, or timing",
  "tradeoff": "1 concise honest tradeoff",
  "uncertainty": "1 honest real-world uncertainty or assumption that could still go wrong"
}}
Rules:
- Set solves_problem=false and grade='Blunder' or 'Mistake' if the idea does NOT physically solve the broken constraint (e.g. squeezing 60 people into 40 chairs, gimmicks like treasure hunts, or ignoring the late speaker).
- Keep cost_delta realistic (integer SGD; negative if it saves money, 0 if free, positive if it costs extra)."""

    if not settings.gemini_api_key:
        return {
            "grade": "Good",
            "symbol": "!",
            "solves_problem": True,
            "cost_delta": 0,
            "one_line": f"Good — testing '{req.idea_text[:60]}'",
            "why_text": "Why it is Good: addresses the active constraint, though real-world logistics need confirmation.",
            "tradeoff": "Requires manual follow-up to confirm availability.",
            "uncertainty": "Unverified externally.",
        }

    try:
        client = _get_client()

        def _call() -> str:
            resp = _generate_with_fallback(
                client,
                settings.gemini_flash_model,
                prompt,
                types.GenerateContentConfig(response_mime_type="application/json", temperature=0.2),
            )
            return resp.text or "{}"

        data = _extract_json(await asyncio.to_thread(_call))
        grade = data.get("grade") if data.get("grade") in ("Excellent", "Good", "Inaccuracy", "Mistake", "Blunder") else "Inaccuracy"
        sym_map = {"Excellent": "!!", "Good": "!", "Inaccuracy": "?!", "Mistake": "?", "Blunder": "??"}
        return {
            "grade": grade,
            "symbol": sym_map[grade],
            "solves_problem": bool(data.get("solves_problem", grade in ("Excellent", "Good"))),
            "cost_delta": int(data.get("cost_delta") or 0),
            "one_line": str(data.get("one_line") or f"{grade} — evaluated your idea."),
            "why_text": str(data.get("why_text") or "Evaluated against seats, budget, and timing."),
            "tradeoff": str(data.get("tradeoff") or "Check practical feasibility before committing."),
            "uncertainty": str(data.get("uncertainty") or "Requires real-world confirmation."),
        }
    except Exception as exc:
        logger.warning("evaluate_custom_idea failed: %s", exc)
        return {
            "grade": "Inaccuracy",
            "symbol": "?!",
            "solves_problem": False,
            "cost_delta": 0,
            "one_line": "Inaccuracy — could not verify this idea automatically.",
            "why_text": "Why it is an Inaccuracy: please specify how it changes room capacity, cost, or timing.",
            "tradeoff": "Needs concrete numbers to verify.",
            "uncertainty": "AI evaluation unavailable.",
        }
