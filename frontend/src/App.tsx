import { useEffect, useRef, useState } from "react";
import {
  AlertTriangle,
  Calendar,
  Check,
  ChevronDown,
  ChevronUp,
  ExternalLink,
  History,
  LayoutGrid,
  MapPin,
  MessageSquare,
  Mic,
  MicOff,
  Redo2,
  RotateCcw,
  Sparkles,
  Undo2,
  Volume2,
  VolumeX,
  X,
} from "lucide-react";
import { api } from "./api";
import { GuidedSim } from "./components/GuidedSim";
import { MissionSelect } from "./components/MissionSelect";
import { TacticalCardHand } from "./components/TacticalCardHand";
import { TimelineWorkspace } from "./components/TimelineWorkspace";
import { VenueSimCanvas } from "./components/VenueSimCanvas";
import { useGeminiLive, type GameCommand } from "./hooks/useGeminiLive";
import {
  playCardSnap,
  playClashBuzz,
  playGoodChime,
  playVictoryChord,
  setSfxMuted,
} from "./soundEffects";
import {
  DEFAULT_CARDS,
  INITIAL_SNAPSHOT,
  RAW_SOURCES,
  applyTacticalCard,
  auditPlanLocal,
  computeScorecard,
  fmtTime,
  parseTimeToMin,
  rebuildMessage,
  type MoveEvaluation,
  type PlanSnapshot,
  type TacticalCard,
  type TimelineSlot,
  type VenueOption,
} from "./strategyData";

const SIM_START_MIN = 17 * 60; // 5:00 PM (1020)
const SIM_MAX_MIN = 23 * 60;   // 11:00 PM (1380)
const SIM_RATE_1X = 30;        // 30 sim-minutes per real second (~12s for 6h night)

interface MoveRecord {
  index: number;
  label: string;
  snapshot: PlanSnapshot;
  evaluation: MoveEvaluation | null;
  affectedSlotId: string | null;
  affectedChip: "venue" | "budget" | "attendees" | null;
}

async function postJson<T>(url: string, body: unknown): Promise<T> {
  const r = await fetch(url, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
  if (!r.ok) throw new Error(await r.text());
  return r.json() as Promise<T>;
}

export function App() {
  const [screen, setScreen] = useState<"guided" | "select" | "play">("guided");
  const [cards, setCards] = useState<TacticalCard[]>(DEFAULT_CARDS);
  const [inventingCard, setInventingCard] = useState(false);
  const [sfxMuted, setSfxMutedState] = useState(false);
  const [history, setHistory] = useState<MoveRecord[]>([
    {
      index: 0,
      label: "Initial crisis",
      snapshot: INITIAL_SNAPSHOT,
      evaluation: null,
      affectedSlotId: null,
      affectedChip: null,
    },
  ]);
  const [cursor, setCursor] = useState(0);

  // 2D Simulation playback state
  const [simTimeMin, setSimTimeMin] = useState<number>(SIM_START_MIN);
  const [isPlaying, setIsPlaying] = useState<boolean>(false);
  const [simSpeed, setSimSpeed] = useState<1 | 4>(1);
  const [runCompleted, setRunCompleted] = useState<boolean>(false);

  // Ghost preview state (AI suggestion or Venue preview)
  const [ghost, setGhost] = useState<{
    label: string;
    actor: "user" | "ai";
    snapshot: PlanSnapshot;
    aiEval?: MoveEvaluation;
    affectedSlotId: string | null;
    affectedChip: "venue" | "budget" | "attendees" | null;
  } | null>(null);

  const [evaluating, setEvaluating] = useState(false);
  const [suggesting, setSuggesting] = useState(false);
  const [feedbackVisible, setFeedbackVisible] = useState(true);
  const [chipWhyOpen, setChipWhyOpen] = useState(false);

  // Collapsed popovers & drawers (closed by default)
  const [venuePopoverOpen, setVenuePopoverOpen] = useState(false);
  const [openDrawer, setOpenDrawer] = useState<"message" | "history" | "sources" | null>(null);

  // Outgoing publish state
  const [webhookUrl, setWebhookUrl] = useState("");
  const [publishing, setPublishing] = useState(false);
  const [publishedResult, setPublishedResult] = useState<{
    brief_url?: string;
    ics_url?: string;
    dispatch_result?: string;
  } | null>(null);

  const guestsInputRef = useRef<HTMLInputElement | null>(null);

  // Current plan snapshot & live local audit
  const current = history[cursor];
  const plan = current.snapshot;
  const audit = auditPlanLocal(plan);
  const simEndMin = Math.min(SIM_MAX_MIN, Math.max(audit.lastEnd, audit.venue.closes_at_min + 15));

  const [budgetText, setBudgetText] = useState(String(plan.budget));
  const [guestsText, setGuestsText] = useState(String(plan.attendees));

  useEffect(() => {
    setBudgetText(String(plan.budget));
    setGuestsText(String(plan.attendees));
  }, [plan.budget, plan.attendees]);

  // Smooth requestAnimationFrame simulation clock
  useEffect(() => {
    if (!isPlaying) return;
    let rafId = 0;
    let lastTs = performance.now();

    const step = (now: number) => {
      const dtSec = Math.min(0.1, Math.max(0, (now - lastTs) / 1000));
      lastTs = now;

      let finished = false;
      setSimTimeMin((prev) => {
        const next = prev + dtSec * SIM_RATE_1X * simSpeed;
        if (next >= simEndMin) {
          finished = true;
          return simEndMin;
        }
        return next;
      });

      if (finished) {
        setIsPlaying(false);
        setRunCompleted(true);
        if (audit.totalIssues === 0) playVictoryChord();
        else playClashBuzz();
        return;
      }

      rafId = requestAnimationFrame(step);
    };

    rafId = requestAnimationFrame(step);
    return () => cancelAnimationFrame(rafId);
  }, [isPlaying, simSpeed, simEndMin]);

  const handleTogglePlay = () => {
    if (isPlaying) {
      setIsPlaying(false);
    } else {
      if (simTimeMin >= simEndMin - 1) {
        setSimTimeMin(SIM_START_MIN);
      }
      setRunCompleted(false);
      setIsPlaying(true);
    }
  };

  const handleRewind = () => {
    setIsPlaying(false);
    setRunCompleted(false);
    setSimTimeMin(SIM_START_MIN);
  };

  const handleToggleSpeed = () => {
    setSimSpeed((s) => (s === 1 ? 4 : 1));
  };

  const handleScrubTime = (minutes: number) => {
    setIsPlaying(false);
    setRunCompleted(false);
    setSimTimeMin(minutes);
  };

  // Gemini Live Voice Co-Op Controller wired directly to 2D game commands!
  const [voiceSessionId, setVoiceSessionId] = useState<string | null>(null);
  const handleGameCommand = (cmd: GameCommand) => {
    const args = cmd.args || {};
    if (cmd.action === "switch_venue") {
      const q = String(args.venue_name || "").toLowerCase();
      const found = plan.venues.find((v) => v.name.toLowerCase().includes(q) || v.neighborhood.toLowerCase().includes(q));
      if (found && found.id !== plan.selected_venue_id) {
        playCardSnap();
        commitMove(
          { ...plan, selected_venue_id: found.id, plan_status: "proposed" },
          `Voice: Switched venue to ${found.name}`,
          { actor: "user", affectedChip: "venue" }
        );
      }
    } else if (cmd.action === "move_timeline_event") {
      const eq = String(args.event_name || "").toLowerCase();
      const mins = parseTimeToMin(String(args.start_time || ""));
      const target = plan.timeline.find((s) => s.title.toLowerCase().includes(eq) || s.kind.includes(eq));
      if (target && mins !== null) {
        playCardSnap();
        const nextTl = plan.timeline.map((s) => (s.id === target.id ? { ...s, start_min: mins } : s));
        commitMove(
          { ...plan, timeline: nextTl, plan_status: "proposed" },
          `Voice: Moved '${target.title}' to ${fmtTime(mins)}`,
          { actor: "user", affectedSlotId: target.id }
        );
      }
    } else if (cmd.action === "play_tactical_card") {
      const cq = String(args.card_title || "").toLowerCase();
      const found = cards.find((c) => c.title.toLowerCase().includes(cq) || c.effect_kind.includes(cq));
      if (found && !(plan.applied_cards || []).includes(found.id)) {
        handlePlayCard(found);
      }
    } else if (cmd.action === "update_budget_or_guests") {
      const field = String(args.field || "").toLowerCase();
      const val = Number(args.value);
      if (!isNaN(val) && val > 0) {
        playCardSnap();
        if (field.includes("budget")) {
          commitMove({ ...plan, budget: val, plan_status: "proposed" }, `Voice: Set budget to S$${val.toLocaleString()}`, { affectedChip: "budget" });
        } else {
          commitMove({ ...plan, attendees: val, plan_status: "proposed" }, `Voice: Set attendees to ${val}`, { affectedChip: "attendees" });
        }
      }
    }
  };
  const live = useGeminiLive(voiceSessionId, handleGameCommand);
  useEffect(() => {
    api.createSession().then((s) => setVoiceSessionId(s.session_id)).catch(() => {});
  }, []);

  const startMission = (snapshot: PlanSnapshot, missionCards: TacticalCard[]) => {
    setCards(missionCards);
    setHistory([
      {
        index: 0,
        label: "Initial crisis",
        snapshot,
        evaluation: null,
        affectedSlotId: null,
        affectedChip: null,
      },
    ]);
    setCursor(0);
    setGhost(null);
    setPublishedResult(null);
    setIsPlaying(false);
    setRunCompleted(false);
    setSimTimeMin(SIM_START_MIN);
    setScreen("play");
    playCardSnap();
  };

  const handlePlayCard = (card: TacticalCard) => {
    if ((plan.applied_cards || []).includes(card.id)) return;
    playCardSnap();
    const next = applyTacticalCard(plan, card);
    commitMove(next, `Played Card: ${card.title}${card.cost ? ` (S$${card.cost})` : ""}`, {
      actor: "user",
      affectedChip: card.effect_kind === "add_capacity" || card.effect_kind === "extend_close" ? "venue" : "budget",
      affectedSlotId: card.effect_kind === "swap_keynote_demos" || card.effect_kind === "earlier_speaker" ? plan.timeline.find((s) => s.kind === "keynote")?.id ?? null : null,
    });
  };

  const handleInventCard = async () => {
    if (inventingCard) return;
    setInventingCard(true);
    try {
      const invented = await postJson<TacticalCard>("/api/strategy/invent-card", {
        current: plan,
        existing_card_titles: cards.map((c) => c.title),
      });
      setCards((prev) => [...prev, invented]);
      playGoodChime();
    } finally {
      setInventingCard(false);
    }
  };

  const commitMove = async (
    nextPlan: PlanSnapshot,
    label: string,
    opts: {
      actor?: "user" | "ai";
      affectedSlotId?: string | null;
      affectedChip?: "venue" | "budget" | "attendees" | null;
      precomputedEval?: MoveEvaluation;
    } = {}
  ) => {
    const before = current.snapshot;
    const msg = rebuildMessage(nextPlan);
    const finalized: PlanSnapshot = {
      ...nextPlan,
      outgoing_subject: msg.subject,
      outgoing_message: msg.body,
    };

    setGhost(null);
    setVenuePopoverOpen(false);
    setRunCompleted(false);
    setEvaluating(true);
    setFeedbackVisible(true);
    setChipWhyOpen(false);

    try {
      const ev =
        opts.precomputedEval ??
        (await postJson<MoveEvaluation>("/api/strategy/evaluate", {
          actor: opts.actor ?? "user",
          move_summary: label,
          before,
          after: finalized,
        }));

      const trimmed = history.slice(0, cursor + 1);
      const record: MoveRecord = {
        index: trimmed.length,
        label,
        snapshot: finalized,
        evaluation: ev,
        affectedSlotId: opts.affectedSlotId ?? null,
        affectedChip: opts.affectedChip ?? null,
      };
      setHistory([...trimmed, record]);
      setCursor(trimmed.length);
    } finally {
      setEvaluating(false);
    }
  };

  const handleTimelineCommit = (
    nextTimeline: TimelineSlot[],
    label: string,
    movedSlotId: string
  ) => {
    commitMove(
      { ...plan, timeline: nextTimeline, plan_status: "proposed" },
      label,
      { actor: "user", affectedSlotId: movedSlotId }
    );
  };

  const commitBudget = () => {
    const n = parseInt(budgetText.replace(/[^0-9]/g, ""), 10);
    if (!isNaN(n) && n >= 200 && n !== plan.budget) {
      commitMove(
        { ...plan, budget: n, plan_status: "proposed" },
        `Set budget to S$${n.toLocaleString()}`,
        { affectedChip: "budget" }
      );
    } else {
      setBudgetText(String(plan.budget));
    }
  };

  const commitGuests = () => {
    const n = parseInt(guestsText.replace(/[^0-9]/g, ""), 10);
    if (!isNaN(n) && n >= 10 && n !== plan.attendees) {
      commitMove(
        { ...plan, attendees: n, plan_status: "proposed" },
        `Set attendees to ${n}`,
        { affectedChip: "attendees" }
      );
    } else {
      setGuestsText(String(plan.attendees));
    }
  };

  const previewVenue = (v: VenueOption) => {
    const next: PlanSnapshot = { ...plan, selected_venue_id: v.id, plan_status: "proposed" };
    setVenuePopoverOpen(false);
    setGhost({
      label: `Switch venue to ${v.name} (S$${v.cost.toLocaleString()}, ${v.capacity} seats, closes ${v.closes_label})`,
      actor: "user",
      snapshot: next,
      affectedSlotId: null,
      affectedChip: "venue",
    });
  };

  const askAiSuggestion = async () => {
    setSuggesting(true);
    try {
      const res = await postJson<{
        move_summary: string;
        proposed: PlanSnapshot;
        evaluation: MoveEvaluation;
      }>("/api/strategy/suggest", { current: plan });

      const movedSlot = res.proposed.timeline.find((ns) => {
        const os = plan.timeline.find((s) => s.id === ns.id);
        return os && (os.start_min !== ns.start_min || os.duration_min !== ns.duration_min);
      });
      const venueChanged = res.proposed.selected_venue_id !== plan.selected_venue_id;

      setGhost({
        label: res.move_summary,
        actor: "ai",
        snapshot: res.proposed,
        aiEval: res.evaluation,
        affectedSlotId: movedSlot?.id ?? null,
        affectedChip: venueChanged ? "venue" : null,
      });
    } finally {
      setSuggesting(false);
    }
  };

  const triggerDisruption = (kind: string) => {
    if (!kind) return;
    if (kind === "budget_cut") {
      commitMove(
        { ...plan, budget: 1500, plan_status: "proposed" },
        "Disruption: Budget cut to S$1,500",
        { affectedChip: "budget" }
      );
    } else if (kind === "speaker_later") {
      commitMove(
        { ...plan, speaker_arrival_min: 20 * 60 + 15, plan_status: "proposed" },
        "Disruption: Speaker delayed to 8:15 PM",
        { affectedSlotId: "t_keynote" }
      );
    } else if (kind === "rsvp_surge") {
      commitMove(
        { ...plan, attendees: 75, plan_status: "proposed" },
        "Disruption: Attendance jumped to 75",
        { affectedChip: "attendees" }
      );
    } else if (kind === "early_close") {
      const nextVenues = plan.venues.map((v) =>
        v.id === plan.selected_venue_id ? { ...v, closes_at_min: 20 * 60, closes_label: "8:00 PM" } : v
      );
      commitMove(
        { ...plan, venues: nextVenues, plan_status: "proposed" },
        `Disruption: ${audit.venue.name} closes early at 8:00 PM`,
        { affectedChip: "venue" }
      );
    }
  };

  const handlePublish = async () => {
    setPublishing(true);
    try {
      const res = await postJson<{
        brief_url?: string;
        ics_url?: string;
        dispatch_result?: string;
      }>("/api/strategy/publish", {
        snapshot: plan,
        webhook_url: webhookUrl.trim() || null,
      });
      setPublishedResult(res);
      const trimmed = history.slice(0, cursor + 1);
      setHistory([
        ...trimmed,
        {
          index: trimmed.length,
          label: "Published live update page & .ics",
          snapshot: { ...plan, plan_status: "published" },
          evaluation: null,
          affectedSlotId: null,
          affectedChip: null,
        },
      ]);
      setCursor(trimmed.length);
    } finally {
      setPublishing(false);
    }
  };

  // Unresolved problems listed cleanly & separately from the move grade
  const unresolvedList: string[] = [];
  const shortRunIssues: string[] = [];
  if (audit.capacityIssue) {
    unresolvedList.push(audit.capacityIssue);
    shortRunIssues.push(`${plan.attendees - audit.venue.capacity} guests unseated`);
  }
  if (audit.budgetIssue) {
    unresolvedList.push(audit.budgetIssue);
    shortRunIssues.push(`S$${(audit.venue.cost - plan.budget).toLocaleString()} over budget`);
  }
  if (audit.speakerIssue) {
    unresolvedList.push(audit.speakerIssue);
    shortRunIssues.push("keynote started before arrival");
  }
  if (audit.closingIssue) {
    unresolvedList.push(audit.closingIssue);
    shortRunIssues.push(`ran past ${audit.venue.closes_label} close`);
  }

  const chipEval =
    feedbackVisible && current.affectedChip && current.evaluation ? current.evaluation : null;

  if (screen === "guided") {
    return <GuidedSim onOpenSandbox={() => setScreen("select")} />;
  }

  if (screen === "select") {
    return <MissionSelect onStartMission={startMission} />;
  }

  const scorecard = computeScorecard(plan, audit);

  return (
    <div className="workspace-shell">
      {/* 1. COMPACT SINGLE-ROW TOP STRIP */}
      <header className="top-strip">
        <div className="top-left">
          <button
            className="btn"
            style={{ padding: "4px 8px" }}
            onClick={() => {
              setIsPlaying(false);
              setScreen("select");
            }}
            title="Back to Mission Select"
          >
            <LayoutGrid size={13} />
          </button>
          <h1>MorphDeck</h1>
          <span className="event-name">{plan.event_title}</span>
          <span className={`status-pill ${plan.plan_status}`}>
            {plan.plan_status === "published"
              ? "Published"
              : plan.plan_status === "confirmed"
              ? "Confirmed"
              : "Proposed"}
          </span>
        </div>

        {/* Direct-Manipulation Parameter Chips */}
        <div className="inline-controls">
          <button
            className={`chip-control clickable ${
              audit.capacityIssue || audit.budgetIssue ? "clash" : current.affectedChip === "venue" ? "changed" : ""
            }`}
            onClick={() => setVenuePopoverOpen(true)}
            title="Click to compare venue alternatives"
          >
            <MapPin size={13} />
            <strong>{audit.venue.name}</strong>
            <span style={{ fontFamily: "var(--font-mono)", fontSize: 11.5 }}>
              S${audit.venue.cost.toLocaleString()} &bull; {audit.venue.capacity} seats
            </span>
          </button>

          <label
            className={`chip-control ${
              audit.budgetIssue ? "clash" : current.affectedChip === "budget" ? "changed" : ""
            }`}
          >
            <span style={{ color: "var(--muted)", fontSize: 11.5 }}>Budget S$</span>
            <input
              className="chip-input"
              value={budgetText}
              onChange={(e) => setBudgetText(e.target.value)}
              onBlur={commitBudget}
              onKeyDown={(e) => e.key === "Enter" && commitBudget()}
              aria-label="Budget in SGD"
            />
          </label>

          <label
            className={`chip-control ${
              audit.capacityIssue ? "clash" : current.affectedChip === "attendees" ? "changed" : ""
            }`}
          >
            <input
              ref={guestsInputRef}
              className="chip-input"
              style={{ width: 34 }}
              value={guestsText}
              onChange={(e) => setGuestsText(e.target.value)}
              onBlur={commitGuests}
              onKeyDown={(e) => e.key === "Enter" && commitGuests()}
              aria-label="Confirmed attendees"
            />
            <span style={{ color: "var(--muted)", fontSize: 11.5 }}>guests</span>
          </label>
        </div>

        {/* Right Compact Controls */}
        <div className="top-actions">
          <button className="btn btn-ink" disabled={suggesting} onClick={askAiSuggestion}>
            <Sparkles size={13} /> {suggesting ? "Thinking…" : "AI Move"}
          </button>

          <select
            className="select"
            value=""
            onChange={(e) => triggerDisruption(e.target.value)}
            aria-label="Simulate disruption"
          >
            <option value="" disabled>Disrupt…</option>
            <option value="budget_cut">Budget cut to S$1,500</option>
            <option value="speaker_later">Speaker delayed to 8:15 PM</option>
            <option value="rsvp_surge">Attendance jumps to 75</option>
            <option value="early_close">Venue closes at 8:00 PM</option>
          </select>

          <button
            className="btn"
            disabled={cursor === 0}
            onClick={() => {
              setGhost(null);
              setRunCompleted(false);
              setCursor((c) => Math.max(0, c - 1));
            }}
            title="Undo"
          >
            <Undo2 size={13} />
          </button>
          <button
            className="btn"
            disabled={cursor >= history.length - 1}
            onClick={() => {
              setGhost(null);
              setRunCompleted(false);
              setCursor((c) => Math.min(history.length - 1, c + 1));
            }}
            title="Redo"
          >
            <Redo2 size={13} />
          </button>

          <button
            className={`btn ${live.connected ? "btn-teal" : ""}`}
            onClick={live.connected ? live.disconnect : live.connect}
            title="Gemini Live Voice Co-Op Controller"
          >
            {live.connected ? <MicOff size={13} /> : <Mic size={13} />}
            {live.connected ? "Live" : ""}
          </button>
          <button
            className="btn"
            onClick={() => {
              const next = !sfxMuted;
              setSfxMutedState(next);
              setSfxMuted(next);
            }}
            title={sfxMuted ? "Unmute sound effects" : "Mute sound effects"}
          >
            {sfxMuted ? <VolumeX size={13} /> : <Volume2 size={13} />}
          </button>

          <button className="btn" onClick={() => setOpenDrawer("message")}>
            <MessageSquare size={13} /> Update
          </button>
          <button className="btn" onClick={() => setOpenDrawer("history")}>
            <History size={13} /> {history.length - 1}
          </button>
          <button className="btn" onClick={() => setOpenDrawer("sources")}>
            Sources
          </button>
          <button
            className="btn"
            onClick={() => {
              setGhost(null);
              setPublishedResult(null);
              setIsPlaying(false);
              setRunCompleted(false);
              setSimTimeMin(SIM_START_MIN);
              setHistory([history[0]]);
              setCursor(0);
            }}
            title="Reset"
          >
            <RotateCcw size={13} />
          </button>
        </div>
      </header>

      {/* 2. COMPACT CONTEXT / RUN-SUMMARY STRIP */}
      <div className="context-strip">
        {runCompleted ? (
          <div className={`run-summary-pill ${unresolvedList.length === 0 ? "clean" : "issues"}`}>
            <div style={{ display: "flex", alignItems: "center", gap: 8, minWidth: 0 }}>
              <span className={`rank-badge rank-${scorecard.rank}`}>{scorecard.rank}</span>
              <span>
                <strong>Rank {scorecard.rank}:</strong> {scorecard.summary}
              </span>
            </div>
            <div style={{ display: "flex", alignItems: "center", gap: 6, flexShrink: 0 }}>
              <button className="btn btn-compact" onClick={handleRewind}>
                <RotateCcw size={12} /> Rewind
              </button>
              {unresolvedList.length === 0 && (
                <button className="btn btn-teal btn-compact" onClick={() => setOpenDrawer("message")}>
                  <ExternalLink size={12} /> Publish Brief
                </button>
              )}
            </div>
          </div>
        ) : (
          <>
            <div className="context-lead">
              {unresolvedList.length > 0 ? (
                <>
                  <strong>Press ▶ Play</strong> to watch the night unfold, or click the venue / drag
                  events below to fix clashes.
                </>
              ) : (
                <>
                  <strong>All constraints satisfied.</strong> Press <strong>▶ Play</strong> to verify
                  the run, or click <strong>Update</strong> to publish.
                </>
              )}
            </div>

            <div className="problem-chips">
              {unresolvedList.length === 0 ? (
                <span className="problem-chip clear">
                  <Check size={12} /> No conflicts
                </span>
              ) : (
                unresolvedList.map((msg) => (
                  <span key={msg} className="problem-chip">
                    <AlertTriangle size={12} /> {msg}
                  </span>
                ))
              )}
            </div>
          </>
        )}
      </div>

      {/* 3. 2D PLAYABLE VENUE SIMULATION CENTERPIECE (~62% VIEWPORT HEIGHT) */}
      <main className="venue-canvas-stage">
        <VenueSimCanvas
          plan={plan}
          ghostPlan={ghost?.snapshot ?? null}
          simTimeMin={simTimeMin}
          isPlaying={isPlaying}
          onClickVenue={() => setVenuePopoverOpen(true)}
          onClickEntrance={() => {
            guestsInputRef.current?.focus();
            guestsInputRef.current?.select();
          }}
          onClickStage={() => {
            const keynote = plan.timeline.find((s) => s.kind === "keynote");
            if (keynote) {
              setIsPlaying(false);
              setRunCompleted(false);
              setSimTimeMin(keynote.start_min);
            }
          }}
        />

        {/* Floating Inline Chess Feedback for Venue / Budget / Guests moves (overlays top of canvas cleanly, zero scroll) */}
        {chipEval && (
          <div className="chip-eval-overlay">
            <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 10 }}>
              <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
                <span className={`grade-chip grade-${chipEval.grade}`}>
                  {chipEval.symbol} {chipEval.grade}
                </span>
                <strong style={{ fontSize: 12.5 }}>{chipEval.explanation}</strong>
              </div>
              <div style={{ display: "flex", gap: 5, flexShrink: 0 }}>
                <button
                  className="btn"
                  style={{ padding: "2px 7px", fontSize: 11 }}
                  onClick={() => setChipWhyOpen((v) => !v)}
                >
                  Why {chipWhyOpen ? <ChevronUp size={12} /> : <ChevronDown size={12} />}
                </button>
                <button
                  className="btn"
                  style={{ padding: "2px 5px" }}
                  onClick={() => setFeedbackVisible(false)}
                  aria-label="Dismiss feedback"
                >
                  <X size={12} />
                </button>
              </div>
            </div>
            {chipWhyOpen && (
              <div className="feedback-details">
                <div><strong>Consequence:</strong> {chipEval.consequence}</div>
                {chipEval.better_alternative && (
                  <div><strong>Better move:</strong> {chipEval.better_alternative}</div>
                )}
                <div><strong>Tradeoff:</strong> {chipEval.tradeoff}</div>
                <div><strong>Uncertainty:</strong> {chipEval.uncertainty}</div>
              </div>
            )}
          </div>
        )}
      </main>

      {/* 3B. COMPACT PLAYABLE TACTICAL CARD HAND */}
      <TacticalCardHand
        cards={cards}
        appliedCardIds={plan.applied_cards || []}
        inventing={inventingCard}
        onPlayCard={handlePlayCard}
        onInventCard={handleInventCard}
      />

      {/* 4. COMPACT BOTTOM GAME TIMELINE & PLAYBACK BAR (~194px) */}
      <TimelineWorkspace
        plan={plan}
        ghostPlan={ghost?.snapshot ?? null}
        ghostLabel={ghost?.label ?? null}
        lastEval={feedbackVisible && current.affectedSlotId ? current.evaluation : null}
        affectedSlotId={current.affectedSlotId}
        evaluating={evaluating}
        simTimeMin={simTimeMin}
        isPlaying={isPlaying}
        simSpeed={simSpeed}
        onTogglePlay={handleTogglePlay}
        onRewind={handleRewind}
        onToggleSpeed={handleToggleSpeed}
        onScrubTime={handleScrubTime}
        onCommitTimeline={handleTimelineCommit}
        onApplyGhost={() => {
          if (!ghost) return;
          commitMove(ghost.snapshot, ghost.label, {
            actor: ghost.actor,
            affectedSlotId: ghost.affectedSlotId,
            affectedChip: ghost.affectedChip,
            precomputedEval: ghost.aiEval,
          });
        }}
        onCancelGhost={() => setGhost(null)}
        onDismissFeedback={() => setFeedbackVisible(false)}
      />

      {/* VENUE ALTERNATIVES POPOVER (Only opens when user clicks Venue chip or Venue room on canvas) */}
      {venuePopoverOpen && (
        <div className="venue-modal-backdrop" onClick={() => setVenuePopoverOpen(false)}>
          <div className="popover-card" onClick={(e) => e.stopPropagation()}>
            <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: 8 }}>
              <h3>Compare Venues</h3>
              <button className="btn" onClick={() => setVenuePopoverOpen(false)}>
                <X size={14} />
              </button>
            </div>
            <div style={{ fontSize: 13, color: "var(--muted)", marginBottom: 10 }}>
              Need <strong>{plan.attendees} seats</strong> within{" "}
              <strong>S${plan.budget.toLocaleString()}</strong>. Preview any venue to see its floorplan
              and closing time before applying.
            </div>

            {plan.venues.map((v) => {
              const isSelected = v.id === plan.selected_venue_id;
              const capShort = v.capacity < plan.attendees;
              const overBudget = v.cost > plan.budget;
              return (
                <div key={v.id} className={`venue-row ${isSelected ? "selected" : ""}`}>
                  <div>
                    <div style={{ fontWeight: 700, fontSize: 14 }}>
                      {v.name}{" "}
                      <span style={{ fontWeight: 400, color: "var(--muted)", fontSize: 12.5 }}>
                        &bull; {v.neighborhood}
                      </span>
                    </div>
                    <div style={{ fontFamily: "var(--font-mono)", fontSize: 12, color: "var(--muted)", marginTop: 2 }}>
                      S${v.cost.toLocaleString()} &bull; {v.capacity} seats &bull; Closes {v.closes_label}
                    </div>
                    {(capShort || overBudget) && (
                      <div style={{ fontSize: 12, color: "var(--blunder)", fontWeight: 600, marginTop: 2 }}>
                        {capShort && `Short ${plan.attendees - v.capacity} seats. `}
                        {overBudget && `Over budget by S$${(v.cost - plan.budget).toLocaleString()}.`}
                      </div>
                    )}
                    <div style={{ fontSize: 11.5, color: "var(--faint)", marginTop: 2 }}>
                      Uncertain: {v.uncertainty}
                    </div>
                  </div>
                  <div style={{ display: "flex", gap: 6, flexShrink: 0 }}>
                    {!isSelected ? (
                      <>
                        <button className="btn" onClick={() => previewVenue(v)}>
                          Ghost Preview
                        </button>
                        <button
                          className="btn btn-ink"
                          onClick={() =>
                            commitMove(
                              { ...plan, selected_venue_id: v.id, plan_status: "proposed" },
                              `Switched venue to ${v.name}`,
                              { affectedChip: "venue" }
                            )
                          }
                        >
                          Select
                        </button>
                      </>
                    ) : (
                      <button
                        className="btn"
                        onClick={() => {
                          const nextVenues = plan.venues.map((x) =>
                            x.id === v.id
                              ? { ...x, booking_status: x.booking_status === "confirmed" ? ("proposed" as const) : ("confirmed" as const) }
                              : x
                          );
                          const confirmed = nextVenues.find((x) => x.id === v.id)?.booking_status === "confirmed";
                          commitMove(
                            { ...plan, venues: nextVenues, plan_status: confirmed ? "confirmed" : "proposed" },
                            confirmed ? `Confirmed booking at ${v.name}` : `Marked ${v.name} as Proposed`,
                            { affectedChip: "venue" }
                          );
                        }}
                      >
                        {v.booking_status === "confirmed" ? "Confirmed ✓" : "Mark Confirmed"}
                      </button>
                    )}
                  </div>
                </div>
              );
            })}
          </div>
        </div>
      )}

      {/* COLLAPSED SLIDE-OVER DRAWERS (Message / History / Sources) */}
      {openDrawer && (
        <div className="popover-backdrop" onClick={() => setOpenDrawer(null)}>
          <aside className="drawer-panel" onClick={(e) => e.stopPropagation()}>
            <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: 14 }}>
              <h3>
                {openDrawer === "message"
                  ? "Outgoing Update & Publish"
                  : openDrawer === "history"
                  ? "Decision History (Replay)"
                  : "Original Sources"}
              </h3>
              <button className="btn" onClick={() => setOpenDrawer(null)}>
                <X size={14} />
              </button>
            </div>

            {openDrawer === "message" && (
              <div style={{ display: "flex", flexDirection: "column", gap: 10 }}>
                <span className={`status-pill ${plan.plan_status}`} style={{ alignSelf: "flex-start" }}>
                  {plan.plan_status === "published" ? "Published Externally" : "Draft — Not Sent"}
                </span>
                <input className="input" value={plan.outgoing_subject} readOnly />
                <textarea className="textarea" rows={5} value={plan.outgoing_message} readOnly />
                <input
                  className="input"
                  value={webhookUrl}
                  onChange={(e) => setWebhookUrl(e.target.value)}
                  placeholder="Optional Discord / Slack webhook URL"
                />
                <button className="btn btn-teal" disabled={publishing} onClick={handlePublish}>
                  <ExternalLink size={14} />
                  {publishing
                    ? "Publishing…"
                    : webhookUrl.trim()
                    ? "Publish Brief + Post Webhook (External)"
                    : "Publish Live Brief Page (External)"}
                </button>
                <div style={{ fontSize: 11.5, color: "var(--faint)" }}>
                  External actions are explicit and never automatic. Publishing creates a live Cloud Run URL and `.ics` calendar file.
                </div>

                {publishedResult?.brief_url && (
                  <div style={{ display: "flex", gap: 8, flexWrap: "wrap", marginTop: 6 }}>
                    <a className="btn" href={publishedResult.brief_url} target="_blank" rel="noreferrer">
                      <ExternalLink size={13} /> Open Live Brief
                    </a>
                    {publishedResult.ics_url && (
                      <a className="btn" href={publishedResult.ics_url}>
                        <Calendar size={13} /> Download .ics
                      </a>
                    )}
                  </div>
                )}
              </div>
            )}

            {openDrawer === "history" && (
              <div style={{ display: "flex", flexDirection: "column", gap: 6 }}>
                <div style={{ fontSize: 12.5, color: "var(--muted)", marginBottom: 6 }}>
                  Click any move to replay the timeline at that exact point.
                </div>
                {history.map((h) => (
                  <button
                    key={h.index}
                    className="venue-row"
                    style={{
                      cursor: "pointer",
                      width: "100%",
                      textAlign: "left",
                      marginTop: 0,
                      borderColor: h.index === cursor ? "var(--ink)" : undefined,
                      borderWidth: h.index === cursor ? 2 : 1,
                    }}
                    onClick={() => {
                      setGhost(null);
                      setRunCompleted(false);
                      setCursor(h.index);
                      setOpenDrawer(null);
                    }}
                  >
                    <span style={{ fontSize: 13, fontWeight: h.index === cursor ? 700 : 500 }}>
                      {h.index}. {h.label}
                    </span>
                    {h.evaluation && (
                      <span className={`grade-chip grade-${h.evaluation.grade}`}>
                        {h.evaluation.symbol}
                      </span>
                    )}
                  </button>
                ))}
              </div>
            )}

            {openDrawer === "sources" && (
              <div style={{ display: "flex", flexDirection: "column", gap: 10 }}>
                {RAW_SOURCES.map((s) => (
                  <div key={s.title} className="venue-row" style={{ display: "block", marginTop: 0 }}>
                    <strong style={{ display: "block", fontSize: 13, marginBottom: 4 }}>{s.title}</strong>
                    <div style={{ fontSize: 12.5, color: "var(--muted)" }}>{s.body}</div>
                  </div>
                ))}
              </div>
            )}
          </aside>
        </div>
      )}
    </div>
  );
}
export default App;
