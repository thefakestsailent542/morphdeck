"""Raw, unprocessed multi-source Chaos Packs (zero hardcoded UI—fed through the exact same Gemini pipeline)."""

from __future__ import annotations

from typing import Dict, List

SAMPLE_PACKS: Dict[str, Dict[str, object]] = {
    "student_event_crisis": {
        "id": "student_event_crisis",
        "name": "Student Event Crisis (Hero Demo)",
        "tagline": "Venue cancelled 48h out + conflicting committee chats + speaker flight delay",
        "default_intent": "Recover our student tech meetup in Singapore within 48 hours. Keep venue costs under S$2,000, make sure we have a projector/AV, resolve all conflicts, and prepare outreach + attendee updates.",
        "artifacts": [
            {
                "source_type": "email",
                "label": "Email: URGENT Venue Cancellation (Campus Hall B)",
                "content": (
                    "From: Campus Facilities Office <facilities@uni.edu.sg>\n"
                    "Subject: URGENT — Booking #8841 Cancelled (Emergency Pipe Repair)\n"
                    "Date: 48 hours before event (Saturday 5:00 PM – 9:30 PM)\n\n"
                    "Hi Organizing Committee,\n"
                    "Due to an unexpected burst pipe in Block B, Seminar Hall B is closed this Saturday. "
                    "We must cancel your booking for 'SG Student AI Builders Night'. "
                    "Your S$400 internal deposit will be refunded, and the Student Council approved an emergency "
                    "off-campus venue budget up to S$2,000. You will need to secure an external space in central Singapore "
                    "(near MRT, projector + Wi-Fi required) and notify attendees ASAP."
                ),
            },
            {
                "source_type": "chat",
                "label": "Telegram Dump: #event-committee-panic",
                "content": (
                    "[10:12] Mei: Wait how many RSVPs do we actually have? Eventbrite says 42 confirmed.\n"
                    "[10:13] Dan: No!! The Google Form from NUS + NTU clubs has 18 more people who didn't register on Eventbrite, so we're at 60 people!!\n"
                    "[10:14] Aisha: Also 14 people marked Halal-only catering and 6 vegetarian. Did anyone tell the caterer the new address yet? They need final address by 5pm today.\n"
                    "[10:16] Dan: Oh no, Dr. Priya (our keynote speaker) just WhatsApped — her flight SQ321 is delayed, she now lands at Changi at 6:45 PM so she can't speak at 6:00 PM! She can only reach central SG by 7:45 PM.\n"
                    "[10:18] Mei: Our Lightning Demos are supposed to be at 7:30 PM and pizza networking at 5:30 PM. Can we swap the order? Also we MUST have a projector and decent mics."
                ),
            },
            {
                "source_type": "document",
                "label": "Doc: Original Run-of-Show & Constraints",
                "content": (
                    "Event: SG Student AI Builders Night (Saturday)\n"
                    "Original Venue: Campus Seminar Hall B (CANCELLED)\n"
                    "Original Schedule:\n"
                    "- 5:00 PM: Doors open & registration\n"
                    "- 5:30 PM: Halal buffet & networking\n"
                    "- 6:00 PM: Keynote — Dr. Priya Nair (AI Systems in Production)\n"
                    "- 7:00 PM: Student Lightning Demos (5 teams)\n"
                    "- 8:30 PM: Q&A and wrap-up (hard stop 9:30 PM)\n"
                    "Hard Requirements: Central Singapore near MRT, projector + HDMI, Wi-Fi, seating for all confirmed attendees."
                ),
            },
        ],
    },
    "lease_contradiction": {
        "id": "lease_contradiction",
        "name": "Lease Contradiction War Room (Generality Proof)",
        "tagline": "Dense tenancy clause vs. WhatsApp promise vs. personal relocation constraints",
        "default_intent": "Audit this Singapore apartment lease against what the agent promised on WhatsApp, check standard CEA/tenancy norms, calculate my real early-exit risk, and draft a firm counter-proposal.",
        "artifacts": [
            {
                "source_type": "document",
                "label": "Draft Tenancy Agreement — Excerpt (Clauses 7.2, 9.1, 11.4)",
                "content": (
                    "Monthly Rent: S$3,400/month. Lease Term: 24 months fixed.\n"
                    "Clause 7.2 (Early Termination): No diplomatic clause is included. Early termination prior to Month 24 "
                    "forfeits the 2-month security deposit (S$6,800) PLUS tenant remains liable for remaining rent until replacement tenant is found.\n"
                    "Clause 9.1 (Minor Repair): Tenant bears first S$350 of every repair per item.\n"
                    "Clause 11.4 (Pets): Strictly no pets allowed on premises under any circumstances."
                ),
            },
            {
                "source_type": "chat",
                "label": "WhatsApp Screenshot: Property Agent (Kevin)",
                "content": (
                    "[Yesterday 4:20 PM] Kevin (Agent): Don't worry lah, landlord is super chill. "
                    "We can definitely do a standard 12-month diplomatic clause if your company relocates you, "
                    "and your small poodle is totally fine as long as you do curtain/sofa cleaning at handover. "
                    "Sign tonight to lock in S$3,400!"
                ),
            },
            {
                "source_type": "voice",
                "label": "My Personal Constraints",
                "content": (
                    "My max monthly budget is S$3,250. I might relocate to Tokyo in 12–14 months, "
                    "I have a small 5kg poodle, and I thought standard Singapore minor repair cap is S$150–S$200, not S$350."
                ),
            },
        ],
    },
}

INCOMING_UPDATES: Dict[str, Dict[str, str]] = {
    "student_event_crisis": {
        "source_type": "update",
        "label": "LIVE UPDATE: Committee Urgent Alert",
        "content": (
            "[JUST NOW] Dan: BIG UPDATE! Dr. Priya managed to hop on an earlier flight—she now lands at 4:00 PM "
            "and CAN make a 6:00 PM keynote slot! HOWEVER, Student Council Finance just emailed: our emergency "
            "external venue cap was trimmed from S$2,000 down to S$1,500 max. And 5 more NTU students just dropped out, so headcount is now 55."
        ),
    },
    "lease_contradiction": {
        "source_type": "update",
        "label": "LIVE UPDATE: Agent WhatsApp Reply",
        "content": (
            "[JUST NOW] Kevin (Agent): Landlord says he will allow the poodle and drop minor repair cap to S$200, "
            "ONLY IF you sign for 24 months at S$3,350 with diplomatic clause kicking in after Month 12 (2 months notice)."
        ),
    },
}
