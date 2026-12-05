# MorphDeck — JustBuildLah with Gemini 4 Submission

**Event:** JustBuildLah with Gemini 4 for Everyone (Google & 65labs, 5 Dec 2026, Google Singapore)  
**Submission Window:** 3:30 pm – 4:00 pm SGT (closes strictly at 4:00 pm SGT)  
**Target Track:** Technical Developers (Builder Track) — eligible for **Best use of Gemini Audio** & **Best use of Managed Agents** special awards.

---

## Required Submission Links & Deliverables

| Deliverable | Requirement (from Official Participant Guide) | MorphDeck Status / Link |
|---|---|---|
| **1. Live Cloud Run Project** | Final project deployed and runnable end-to-end on Google Cloud Run | **LIVE:** https://morphdeck-992897151499.asia-southeast1.run.app (Health: `/api/health` -> `200 OK`, `store: firestore`, `gcp_project: justbuildlah2026`) |
| **2. Public GitHub Repository** | Public repo, open-source under an approved license (MIT), zero API keys/private data | https://github.com/thefakestsailent542/morphdeck (MIT `LICENSE`, `.env`/credentials excluded via `.gitignore`) |
| **3. Demo Video (<= 3 min)** | Max 3 minutes; first 10s states who it's for + what they get with result on screen | Record using the 3-minute script below before 4:00 pm SGT |
| **4. Official Submission Form** | Submit to the correct track pool before 4:00 pm SGT | Technical Developers: https://gavel-65labs.vercel.app/submit/q1pt8ilcys0qcsrsvc154re8kaz4wqqm <br> *(Prompt Builders form if applicable: https://gavel-65labs.vercel.app/submit/x6k9hciyrcuazqv8zi3v05zkubrw1lgx)* |

---

## Official Judging Criteria Alignment

Judges evaluate four criteria in prelims (4:00–5:00 pm SGT) and finals (5:00–5:45 pm SGT, 3 min pitch + demo, no Q&A):

### 1. Use of Gemini and Google Services
- **Gemini 2.5 Native Audio Live (`gemini-2.5-flash-native-audio-preview-12-2025`):** Powers a full-duplex WebSocket voice co-pilot (`/ws/live/{session_id}`) with raw PCM audio streaming, barge-in, live `You:` / `MorphDeck:` transcription, proactive crisis alerts, and non-blocking function calling that directly mutates the venue, timeline, constraints, and published brief.
- **Gemini 3.5 Flash Lite (`gemini-3.5-flash-lite`):** Powers fast structured JSON evaluation for chess-style move grading (`!!` to `??`), honest "Consult AI" suggestions that explicitly call out unverified assumptions, custom user idea grading, multimodal/text custom event extraction, and tactical card invention.
- **Google Cloud Run (`asia-southeast1`):** Single-container deployment with `--session-affinity` and `--timeout=3600` to keep long-lived WebSocket audio and SSE streams stable.
- **Google Cloud Firestore:** Persists live sessions and published public briefs (`/brief/{brief_id}`) on GCP project `justbuildlah2026`.
- **GCP Secret Manager:** Securely mounts `GEMINI_API_KEY` at runtime without touching git or container images.

### 2. Technical Merit
- **Dual-loop asynchronous WebSocket bridge (`backend/live_conductor.py`):** Concurrently pumps browser microphone PCM frames upstream, streams Gemini native audio + transcripts downstream, injects proactive backend alerts into the live model session, and executes non-blocking tool calls without stalling audio playback.
- **Deterministic + LLM hybrid verification (`backend/strategy_engine.py` + `frontend/src/strategyData.ts`):** Every move's hard constraints (seat capacity, budget overrun, speaker arrival vs. keynote slot, venue curfew) are audited deterministically while Gemini produces human-grade tactical explanations, alternatives, tradeoffs, and uncertainty flags—preventing hallucinated "everything looks great" approvals.
- **Verification checks performed:** End-to-end TypeScript + Vite production build (`npm run build`), Python backend import check, Cloud Run `/api/health` Firestore & Gemini verification, and `.gitignore`/secret-leak audit.

### 3. Execution
- Runs end-to-end on the live Cloud Run deployment with zero login friction:
  1. Choose a preset event or paste your own messy event notes ("Use my own event").
  2. Rehearse all 3 escalating problems visually on the 2D venue room (`VenueSimCanvas`: each dot = 1 guest).
  3. Test preset options, type a custom idea, or click **Consult AI**, and inspect chess-style grades + WHY in the **Review Moves** drawer.
  4. Talk live to MorphDeck via Gemini Native Audio Live.
  5. Publish the final revised schedule, guest message, live Firestore brief URL (`/brief/{brief_id}`), and `.ics` calendar file.

### 4. Wow Factor
- Instead of another chat box, MorphDeck turns real-world event planning chaos into a **playable 2D architectural rehearsal table with chess-engine move grading and a live voice co-pilot**. Watching 20 unseated guest dots visually spill outside the room, testing a custom fix or asking the AI advisor, seeing an honest `!!` or `??` grade with explicit unverified-fact warnings, and immediately publishing a live shareable brief + `.ics` makes the value unforgettable in under 30 seconds.

---

## 3-Minute Demo Video Script (Following Official Tips)

> **Official Tip:** *"Use the first 10 seconds to say who it is for and what they get, with the input or result on screen as you say it. Then show one workflow, point out the step Gemini handles, and end on what the user can now do."*

1. **0:00 – 0:15 (Hook — Result on Screen):**
   - Show the live Cloud Run URL (`morphdeck-992897151499.asia-southeast1.run.app`) with the 2D venue room simulation running and dots representing seated vs. unseated guests.
   - *"MorphDeck is for anyone running live community events or workshops. Instead of discovering venue, speaker, or curfew disasters on event night, you rehearse the entire night visually in 2D, get chess-style AI move grades, and steer fixes by voice."*
2. **0:15 – 0:50 (Start & Problem 1 — Seating Overflow):**
   - Start a scenario (or briefly show *"Use my own event"* where Gemini 3.5 Flash Lite structures messy notes into a playable simulation).
   - Watch Problem 1 play out: *"20 guests need seats"* visually on the 2D floorplan.
   - Click **Consult AI** to show an honest, creative suggestion clearly labeled with tradeoffs and unverified assumptions — or type a custom user idea and let **Gemini 3.5 Flash Lite** grade it with chess notation (`!!`, `!`, `?!`, `?`, `??`) and **WHY**.
3. **0:50 – 1:45 (Live Voice Co-Pilot — Gemini 2.5 Native Audio Live):**
   - Turn on the **Live Voice** mic and speak naturally (e.g., ask about the late speaker clash or curfew).
   - Point out the live `You:` / `MorphDeck:` transcript and real-time voice response powered by **Gemini 2.5 Native Audio Live** over Cloud Run WebSockets with tool calling.
4. **1:45 – 2:30 (Resolve Remaining Clashes & Review Moves):**
   - Resolve the speaker clash and venue curfew; open the **Review Moves** drawer to show the full chess-style decision history and optional **Advanced Sandbox** timeline view.
5. **2:30 – 2:55 (Publish & Real-World Output):**
   - Click **Publish** to generate the live Firestore-backed public brief (`/brief/{brief_id}`), copy-ready guest message, and `.ics` calendar invite.
   - *"Now the organizer has a conflict-free schedule, a live shareable brief hosted on Cloud Run + Firestore, and a calendar invite ready to send in one click."*

---

## Pre-Submission Checklist

- [x] Built from scratch during JustBuildLah with Gemini 4 (5 Dec 2026)
- [x] Deployed live on Google Cloud Run (`https://morphdeck-992897151499.asia-southeast1.run.app`)
- [x] `/api/health` verified `200 OK` with Firestore (`justbuildlah2026`) and Gemini configured
- [x] Open-source approved license included ([LICENSE](./LICENSE), MIT)
- [x] `.gitignore` audited — `.env`, service-account JSONs, `.venv/`, and `node_modules/` excluded; zero secrets in repo
- [x] `README.md` and `SUBMISSION.md` complete
- [ ] Confirm GitHub repository `https://github.com/thefakestsailent542/morphdeck` is **Public** and pushed
- [ ] Record <= 3-minute demo video
- [ ] Submit all 3 links to the Technical Developers Gavel form before **4:00 pm SGT**
