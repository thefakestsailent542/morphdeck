# MorphDeck

**Rehearse live event crises in 2D before they happen — with chess-style AI move grading and a real-time Gemini Live voice co-pilot.**

- **Live App (Google Cloud Run):** https://morphdeck-992897151499.asia-southeast1.run.app
- **Health Endpoint:** https://morphdeck-992897151499.asia-southeast1.run.app/api/health
- **Hackathon:** Built from scratch for **JustBuildLah with Gemini 4 for Everyone** (Google Singapore & 65labs, 5 Dec 2026)
- **Submission Guide & Checklist:** [SUBMISSION.md](./SUBMISSION.md)

---

## Why MorphDeck?

Event organizers juggle fragmented emails, WhatsApp updates, venue limits, late speakers, and strict curfews. Standard AI chatbots spit out generic bullet lists that hide tradeoffs and miss real spatial or timing clashes.

**MorphDeck turns messy event logistics into an interactive 2D rehearsal table:**
1. **Pick a scenario or paste your own event** — start from a realistic crisis or drop raw emails/notes so Gemini extracts your venues, budget, headcount, speaker arrival, and schedule.
2. **Watch clashes happen visually on a 2D venue canvas** — every dot is one guest. Instantly see seating overflow, speaker-schedule collisions, and curfew overruns before guests arrive.
3. **Make moves, test custom ideas, or consult AI** — choose an action, type your own creative fix, or ask MorphDeck's AI advisor for an unverified outside-the-box suggestion. Every move receives a **chess-style grade (`!!`, `!`, `?!`, `?`, `??`)** with explicit **WHY**, **tradeoffs**, and **what still needs human verification**.
4. **Steer hands-free with Gemini Live Voice** — talk to MorphDeck over bidirectional native audio (`You:` / `MorphDeck:` live transcript) to discuss tradeoffs, switch venues, adjust timings, or dispatch actions.
5. **Publish an executable plan** — generate a shareable Firestore-backed public brief (`/brief/{brief_id}`), downloadable `.ics` calendar file, and copy-ready guest message (with optional Discord/Telegram/Resend webhook dispatch).

---

## Architecture

MorphDeck ships as a **single-container full-stack application** on Google Cloud Run (`asia-southeast1`, project `justbuildlah2026`).

```text
Browser (React 18 + Vite + TypeScript + 2D HTML5 Canvas + Web Audio PCM)
   │
   ├── REST & SSE (/api/*) ─────────────────────────┐
   ├── Bidirectional Audio WS (/ws/live/{id}) ──────┤
   │                                                ▼
   │                         Cloud Run Container (FastAPI + Uvicorn, Python 3.12)
   │                            ├── backend/strategy_engine.py  ──► Gemini 3.5 Flash Lite
   │                            │     (move grading, custom missions, AI advisor, custom ideas)
   │                            ├── backend/live_conductor.py   ──► Gemini 2.5 Native Audio Live
   │                            │     (16kHz/24kHz PCM voice, live transcripts, tool calls)
   │                            ├── backend/orchestrator.py     ──► Multi-agent conflict & constraint engine
   │                            ├── backend/store.py            ──► Google Cloud Firestore (sessions + briefs)
   │                            └── backend/config.py           ──► GCP Secret Manager (GEMINI_API_KEY)
```

### How Gemini & Google Cloud Services Work Together

| Component | Model / Service | Role in MorphDeck |
|---|---|---|
| **Real-Time Voice Co-Pilot** | **Gemini 2.5 Native Audio Live** (`gemini-2.5-flash-native-audio-preview-12-2025`) | Bidirectional WebSocket audio stream (`/ws/live/{session_id}`) with barge-in, live input/output transcription, proactive crisis alerts, and non-blocking function calling (`switch_venue`, `move_timeline_event`, `update_constraint`, `resolve_conflict`, `select_option`, `redirect_agent`, `dispatch_action`). |
| **Strategy & Grading Engine** | **Gemini 3.5 Flash Lite** (`gemini-3.5-flash-lite`) | Low-latency structured JSON reasoning for chess-style move evaluation, custom user idea grading, honest "Consult AI" suggestions (with explicit uncertainty flags), custom event parsing from messy text/uploads, and tactical card invention. |
| **Compute & WebSockets** | **Google Cloud Run** (`asia-southeast1`) | Multi-stage Docker build (Node 22 frontend + Python 3.12 FastAPI runtime) with `--session-affinity` and `--timeout=3600` for uninterrupted live audio & SSE streams. |
| **Persistence** | **Google Cloud Firestore** | Persists active sessions (`sessions`) and published public event briefs (`briefs`) across container restarts; automatic in-memory fallback for zero-config local dev. |
| **Secrets** | **GCP Secret Manager** | Injects `GEMINI_API_KEY` (and optional webhook/email tokens) securely at runtime on Cloud Run — zero credentials in git. |

---

## Repository Structure

```text
morphdeck/
├── backend/
│   ├── main.py              # FastAPI app, REST/SSE/WebSocket routes, SPA static mount
│   ├── live_conductor.py    # Dual-loop Gemini 2.5 Native Audio Live WebSocket bridge + tools
│   ├── strategy_engine.py   # Chess-style move evaluator, Consult AI, custom event & idea engine
│   ├── orchestrator.py      # Multi-agent workspace bootstrap, conflict & constraint propagation
│   ├── executor.py          # Live brief HTML renderer, .ics generator, optional webhook/email dispatch
│   ├── store.py             # Firestore-backed state & brief store + SSE/Live pub-sub bus
│   ├── config.py            # Environment & GCP Secret Manager config loader
│   ├── models.py            # Pydantic state & API schemas
│   ├── sample_packs.py      # Curated event crisis packs & disruption injections
│   └── requirements.txt     # Python dependencies
├── frontend/
│   ├── src/
│   │   ├── components/
│   │   │   ├── GuidedSim.tsx        # Guided 3-problem rehearsal flow, chess grades & Review Moves drawer
│   │   │   ├── VenueSimCanvas.tsx   # Live 2D architectural venue simulation (each dot = 1 guest)
│   │   │   ├── TimelineWorkspace.tsx# Interactive Advanced Sandbox timeline & clash visualizer
│   │   │   ├── TacticalCardHand.tsx # Playable & AI-invented tactical cards
│   │   │   └── primitives/          # Constraint deck, conflict resolver, agent pods, action dispatch
│   │   ├── hooks/useGeminiLive.ts   # Browser Web Audio PCM capture/playback + WebSocket client
│   │   ├── strategyData.ts          # Scenarios, local deterministic audit & scoring helpers
│   │   └── App.tsx                  # Guided mode + Advanced Sandbox shell
│   └── package.json
├── Dockerfile               # Multi-stage Node 22 + Python 3.12 Cloud Run container
├── .env.example             # Environment variable template (no real secrets)
├── SUBMISSION.md            # JustBuildLah Gemini 4 hackathon submission brief & checklist
└── LICENSE                  # MIT License
```

---

## Local Development Setup

### Prerequisites
- Python 3.12+
- Node.js 20+ (22 recommended)
- A Gemini API key from Google AI Studio (`GEMINI_API_KEY`)

### 1. Configure Environment
```bash
cp .env.example .env
# Edit .env and set GEMINI_API_KEY=...
# Optional: set GEMINI_FLASH_MODEL=gemini-3.5-flash-lite
```

> `.env` is excluded via `.gitignore` and never committed. When `GOOGLE_CLOUD_PROJECT` is unset locally, MorphDeck automatically uses its in-memory store so you can run locally without GCP credentials.

### 2. Run the Backend
```bash
python -m venv .venv
# Windows PowerShell: .\.venv\Scripts\Activate.ps1
# macOS / Linux:      source .venv/bin/activate
pip install -r backend/requirements.txt
uvicorn backend.main:app --reload --port 8080
```

### 3. Run the Frontend (Dev Mode)
In a second terminal:
```bash
cd frontend
npm install
npm run dev
```
Open `http://localhost:5173` (Vite proxies `/api` and `/ws` to `http://localhost:8080`), or build the SPA (`npm run build`) and serve everything from `http://localhost:8080`.

---

## Deploy to Google Cloud Run

```bash
gcloud run deploy morphdeck \
  --source . \
  --project=justbuildlah2026 \
  --region=asia-southeast1 \
  --allow-unauthenticated \
  --session-affinity \
  --timeout=3600 \
  --memory=1Gi \
  --set-env-vars="GOOGLE_CLOUD_PROJECT=justbuildlah2026,GEMINI_FLASH_MODEL=gemini-3.5-flash-lite,GEMINI_LIVE_MODEL=gemini-2.5-flash-native-audio-preview-12-2025" \
  --set-secrets="GEMINI_API_KEY=GEMINI_API_KEY:latest"
```

Verify the deployment:
```bash
curl https://morphdeck-992897151499.asia-southeast1.run.app/api/health
```
Expected response:
```json
{
  "status": "ok",
  "store": "firestore",
  "gcp_project": "justbuildlah2026",
  "gemini_configured": true,
  "flash_model": "gemini-3.5-flash-lite",
  "live_model": "gemini-2.5-flash-native-audio-preview-12-2025"
}
```

---

## License

Released under the [MIT License](./LICENSE).
