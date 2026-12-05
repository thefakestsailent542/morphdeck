"""Real-world execution: outbound webhook/email dispatch, live Cloud Run /brief/{id} page, and .ics calendar export."""

from __future__ import annotations

import html
import logging
import uuid
from datetime import datetime, timezone
from typing import Any, Dict, List, Optional

import httpx

from backend.config import get_settings
from backend.models import ActionDispatchItem, ActionDispatchRequest, SituationState, utc_now_iso
from backend.store import store

logger = logging.getLogger("morphdeck.executor")


def _format_ics_dt(iso_str: Optional[str], fallback: str) -> str:
    raw = iso_str or fallback
    try:
        dt = datetime.fromisoformat(raw.replace("Z", "+00:00"))
        return dt.astimezone(timezone.utc).strftime("%Y%m%dT%H%M%SZ")
    except Exception:
        return datetime.now(timezone.utc).strftime("%Y%m%dT%H%M%SZ")


def generate_ics(brief: Dict[str, Any]) -> str:
    action = brief.get("action", {})
    now_stamp = datetime.now(timezone.utc).strftime("%Y%m%dT%H%M%SZ")
    dt_start = _format_ics_dt(action.get("calendar_start_iso"), "2026-12-12T17:00:00+08:00")
    dt_end = _format_ics_dt(action.get("calendar_end_iso"), "2026-12-12T21:30:00+08:00")
    summary = (action.get("subject") or brief.get("title") or "MorphDeck Action").replace("\n", " ")
    location = (action.get("calendar_location") or "Confirmed Location").replace("\n", " ")
    desc = (action.get("body") or "").replace("\n", "\\n")
    uid = f"{brief.get('brief_id', uuid.uuid4().hex[:8])}@morphdeck.run.app"

    lines = [
        "BEGIN:VCALENDAR",
        "VERSION:2.0",
        "PRODID:-//MorphDeck//Gemini 4 Buildathon//EN",
        "CALSCALE:GREGORIAN",
        "METHOD:PUBLISH",
        "BEGIN:VEVENT",
        f"UID:{uid}",
        f"DTSTAMP:{now_stamp}",
        f"DTSTART:{dt_start}",
        f"DTEND:{dt_end}",
        f"SUMMARY:{summary}",
        f"LOCATION:{location}",
        f"DESCRIPTION:{desc}",
        "END:VEVENT",
        "END:VCALENDAR",
    ]
    return "\r\n".join(lines) + "\r\n"


def render_brief_html(brief: Dict[str, Any]) -> str:
    title = html.escape(str(brief.get("title", "MorphDeck Live Brief")))
    objective = html.escape(str(brief.get("objective", "")))
    updated_at = html.escape(str(brief.get("updated_at", "")))
    action = brief.get("action", {})
    subject = html.escape(str(action.get("subject", "")))
    body = html.escape(str(action.get("body", ""))).replace("\n", "<br/>")
    location = html.escape(str(action.get("calendar_location", "TBD")))
    brief_id = html.escape(str(brief.get("brief_id", "")))

    selected_opt = brief.get("selected_option")
    opt_html = ""
    if selected_opt:
        metrics_html = "".join(
            f"<span class='chip'><strong>{html.escape(str(k))}:</strong> {html.escape(str(v))}</span>"
            for k, v in (selected_opt.get("metrics") or {}).items()
        )
        link = selected_opt.get("source_url")
        link_html = (
            f"<a href='{html.escape(link)}' target='_blank' rel='noreferrer'>Verified Source &rarr;</a>"
            if link
            else ""
        )
        opt_html = f"""
        <section class="card">
          <h2>Locked Decision</h2>
          <h3>{html.escape(str(selected_opt.get('title', '')))}</h3>
          <p class="muted">{html.escape(str(selected_opt.get('subtitle', '')))}</p>
          <div class="chips">{metrics_html}</div>
          {link_html}
        </section>
        """

    seq_rows = "".join(
        f"<li><strong>{html.escape(str(s.get('time_or_order', '')))}</strong> — "
        f"{html.escape(str(s.get('title', '')))} "
        f"<span class='badge {html.escape(str(s.get('status', 'ready')))}'>{html.escape(str(s.get('status', 'ready')))}</span>"
        f"<div class='muted'>{html.escape(str(s.get('note', '')))}</div></li>"
        for s in brief.get("sequence", [])
    )

    return f"""<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1" />
  <title>{title} — MorphDeck Live Brief</title>
  <style>
    body {{ font-family: Inter, system-ui, -apple-system, sans-serif; background: #090d16; color: #e2e8f0; margin: 0; padding: 32px 16px; }}
    .wrap {{ max-width: 780px; margin: 0 auto; }}
    .pill {{ display: inline-block; background: #10b98122; color: #34d399; border: 1px solid #10b98155; padding: 4px 10px; border-radius: 999px; font-size: 12px; font-weight: 600; }}
    h1 {{ margin: 12px 0 6px; font-size: 28px; color: #f8fafc; }}
    .muted {{ color: #94a3b8; font-size: 14px; }}
    .card {{ background: #111827; border: 1px solid #1f2937; border-radius: 14px; padding: 20px; margin-top: 18px; }}
    .chips {{ display: flex; flex-wrap: wrap; gap: 8px; margin: 12px 0; }}
    .chip {{ background: #1e293b; border: 1px solid #334155; padding: 5px 10px; border-radius: 8px; font-size: 13px; }}
    ul {{ padding-left: 18px; line-height: 1.6; }}
    li {{ margin-bottom: 10px; }}
    .badge {{ font-size: 11px; text-transform: uppercase; padding: 2px 7px; border-radius: 6px; background: #1e293b; color: #38bdf8; margin-left: 6px; }}
    .btn {{ display: inline-block; margin-top: 14px; background: #3b82f6; color: white; text-decoration: none; padding: 10px 16px; border-radius: 10px; font-weight: 600; font-size: 14px; }}
    a {{ color: #60a5fa; }}
  </style>
</head>
<body>
  <div class="wrap">
    <span class="pill">LIVE CLOUD RUN BRIEF &bull; UPDATED {updated_at}</span>
    <h1>{title}</h1>
    <p class="muted">{objective}</p>
    <a class="btn" href="/api/briefs/{brief_id}/calendar.ics">Download Calendar Invite (.ics)</a>

    <section class="card">
      <h2>Dispatched Update: {subject}</h2>
      <p><strong>Location:</strong> {location}</p>
      <div style="margin-top:10px; line-height:1.6;">{body}</div>
    </section>

    {opt_html}

    <section class="card">
      <h2>Updated Run-of-Show / Action Sequence</h2>
      <ul>{seq_rows}</ul>
    </section>
  </div>
</body>
</html>"""


async def execute_action(
    session_id: str, req: ActionDispatchRequest, base_url: str
) -> ActionDispatchItem:
    state = store.get_session(session_id)
    if not state:
        raise ValueError("Session not found")

    action = next((a for a in state.actions if a.id == req.action_id), None)
    if not action:
        raise ValueError(f"Action '{req.action_id}' not found")

    if req.subject is not None:
        action.subject = req.subject
    if req.body is not None:
        action.body = req.body
    if req.recipient is not None:
        action.recipient = req.recipient

    settings = get_settings()
    effective_base = (settings.public_base_url or base_url).rstrip("/")

    # 1. Always publish a real live Cloud Run brief in Firestore + .ics endpoint
    brief_id = state.published_brief_id or uuid.uuid4().hex[:8]
    state.published_brief_id = brief_id
    selected_opt = next((o.model_dump() for o in state.options if o.selected), None)
    brief_payload = {
        "brief_id": brief_id,
        "session_id": session_id,
        "title": state.title,
        "objective": state.objective,
        "action": action.model_dump(),
        "selected_option": selected_opt,
        "sequence": [s.model_dump() for s in state.sequence],
        "constraints": [c.model_dump() for c in state.constraints],
        "updated_at": utc_now_iso(),
    }
    store.save_brief(brief_id, brief_payload)

    brief_url = f"{effective_base}/brief/{brief_id}"
    ics_url = f"{effective_base}/api/briefs/{brief_id}/calendar.ics"
    action.brief_url = brief_url
    action.ics_url = ics_url

    # 2. Real external dispatch if webhook/Telegram/Resend configured
    delivery_notes: List[str] = [f"Published live brief ({brief_url}) & .ics invite"]
    webhook_url = (req.webhook_url or settings.discord_webhook_url or "").strip()

    async with httpx.AsyncClient(timeout=10.0) as client:
        if webhook_url:
            try:
                content = f"**{action.subject}**\n\n{action.body}\n\nLive Brief: {brief_url}"
                resp = await client.post(webhook_url, json={"content": content, "text": content})
                if resp.status_code < 300:
                    delivery_notes.append("Delivered live to Webhook")
                else:
                    delivery_notes.append(f"Webhook returned HTTP {resp.status_code}")
            except Exception as exc:
                delivery_notes.append(f"Webhook error: {str(exc)[:80]}")

        if settings.telegram_bot_token and settings.telegram_chat_id:
            try:
                tg_url = f"https://api.telegram.org/bot{settings.telegram_bot_token}/sendMessage"
                resp = await client.post(
                    tg_url,
                    json={
                        "chat_id": settings.telegram_chat_id,
                        "text": f"{action.subject}\n\n{action.body}\n\nLive Brief: {brief_url}",
                    },
                )
                if resp.status_code < 300:
                    delivery_notes.append("Delivered live to Telegram")
            except Exception as exc:
                delivery_notes.append(f"Telegram error: {str(exc)[:80]}")

        if settings.resend_api_key and (req.recipient or settings.resend_to_email):
            to_addr = req.recipient if (req.recipient and "@" in req.recipient) else settings.resend_to_email
            if to_addr and "@" in to_addr:
                try:
                    resp = await client.post(
                        "https://api.resend.com/emails",
                        headers={"Authorization": f"Bearer {settings.resend_api_key}"},
                        json={
                            "from": settings.resend_from_email,
                            "to": [to_addr],
                            "subject": action.subject,
                            "text": f"{action.body}\n\nLive Brief: {brief_url}",
                        },
                    )
                    if resp.status_code < 300:
                        delivery_notes.append(f"Sent real email to {to_addr}")
                except Exception as exc:
                    delivery_notes.append(f"Email error: {str(exc)[:80]}")

    action.status = "dispatched"
    action.dispatch_result = " | ".join(delivery_notes)
    state.status = "dispatched"
    store.add_log(state, "Executor", f"DISPATCHED '{action.title}': {action.dispatch_result}", "action")
    await store.publish_state(state, "action_dispatched")
    return action
