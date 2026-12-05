import { useEffect, useRef, useState } from "react";
import gsap from "gsap";
import {
  ArrowLeft,
  Calendar,
  Check,
  ChevronDown,
  Copy,
  ExternalLink,
  History,
  Lightbulb,
  Mic,
  MicOff,
  Play,
  RotateCcw,
  Sliders,
  Sparkles,
  Volume2,
  VolumeX,
} from "lucide-react";
import { api } from "../api";
import { useGeminiLive } from "../hooks/useGeminiLive";
import {
  playCardSnap,
  playClashBuzz,
  playGoodChime,
  playVictoryChord,
  setSfxMuted,
} from "../soundEffects";
import {
  INITIAL_SNAPSHOT,
  MISSION_2_SNAPSHOT,
  RAW_SOURCES,
  fmtTime,
  rebuildMessage,
  type MoveEvaluation,
  type PlanSnapshot,
  type VenueOption,
} from "../strategyData";
import { VenueSimCanvas } from "./VenueSimCanvas";

type Step =
  | "choose"
  | "intro"
  | "playing_overflow"
  | "room_choice"
  | "playing_split"
  | "split_result"
  | "playing_bigger"
  | "speaker_intro"
  | "playing_speaker_clash"
  | "speaker_choice"
  | "playing_car"
  | "car_result"
  | "playing_curfew"
  | "curfew_choice"
  | "playing_success"
  | "done";

interface MoveLogItem {
  id: number;
  title: string;
  grade: "Brilliant" | "Excellent" | "Good" | "Inaccuracy" | "Mistake" | "Blunder";
  symbol: "!!" | "!" | "?!" | "?" | "??";
  oneLine: string;
  whyText: string;
  tradeoff: string;
  uncertainty: string;
  retryStep: "room_choice" | "speaker_choice" | "curfew_choice";
}

interface IngeniousIdea {
  title: string;
  cost_delta: number;
  summary: string;
  why_brilliant: string;
  tradeoff: string;
  uncertainty: string;
  guest_note: string;
}

interface Props {
  onOpenSandbox: () => void;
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

function getBaseVenue(p: PlanSnapshot): VenueOption {
  return p.venues.find((v) => v.id === p.selected_venue_id) || p.venues[0];
}

function getBiggerVenue(p: PlanSnapshot): VenueOption {
  const fit = p.venues.filter((v) => v.capacity >= p.attendees && v.id !== p.selected_venue_id);
  if (fit.length) return fit.sort((a, b) => a.cost - b.cost)[0];
  return p.venues[p.venues.length - 1] || p.venues[0];
}

function makeSecondRoomPlan(base: PlanSnapshot): PlanSnapshot {
  const cur = getBaseVenue(base);
  const venues = base.venues.map((v) =>
    v.id === cur.id
      ? {
          ...v,
          name: `${cur.name} + Room B`,
          capacity: Math.max(base.attendees, cur.capacity + 25),
          cost: cur.cost + 250,
        }
      : v
  );
  const next: PlanSnapshot = { ...base, venues };
  const msg = rebuildMessage(next);
  return { ...next, outgoing_subject: msg.subject, outgoing_message: msg.body };
}

function makeBiggerRoomPlan(base: PlanSnapshot): PlanSnapshot {
  const bigger = getBiggerVenue(base);
  const next: PlanSnapshot = { ...base, selected_venue_id: bigger.id };
  const msg = rebuildMessage(next);
  return { ...next, outgoing_subject: msg.subject, outgoing_message: msg.body };
}

function makeExpressCarPlan(base: PlanSnapshot): PlanSnapshot {
  const next: PlanSnapshot = {
    ...base,
    speaker_arrival_min: Math.max(17 * 60 + 30, base.speaker_arrival_min - 45),
    extra_costs: (base.extra_costs || 0) + 120,
  };
  const msg = rebuildMessage(next);
  return { ...next, outgoing_subject: msg.subject, outgoing_message: msg.body };
}

/** Moves talk to speaker arrival, leaving Q&A running 15 min past closing so Problem 3 (Curfew) triggers! */
function makeSwappedTalkWithCurfew(base: PlanSnapshot): PlanSnapshot {
  const keynote = base.timeline.find((s) => s.kind === "keynote");
  const demos = base.timeline.find((s) => s.kind === "demos");
  const kStart = keynote?.start_min ?? 18 * 60;
  const arrival = base.speaker_arrival_min;
  const venue = getBaseVenue(base);

  const timeline = base.timeline.map((s) => {
    if (demos && s.id === demos.id) {
      return { ...s, start_min: kStart, duration_min: Math.max(45, arrival - kStart) };
    }
    if (keynote && s.id === keynote.id) {
      return { ...s, start_min: arrival, duration_min: 60 };
    }
    if (s.kind === "wrap") {
      return { ...s, start_min: arrival + 60, duration_min: Math.max(45, venue.closes_at_min - (arrival + 60) + 20) };
    }
    return s;
  });
  const next: PlanSnapshot = { ...base, timeline };
  const msg = rebuildMessage(next);
  return { ...next, outgoing_subject: msg.subject, outgoing_message: msg.body };
}

function makeTrimmedWrapPlan(base: PlanSnapshot): PlanSnapshot {
  const venue = getBaseVenue(base);
  const timeline = base.timeline.map((s) => {
    if (s.kind === "wrap") {
      return { ...s, duration_min: Math.max(20, venue.closes_at_min - s.start_min) };
    }
    return s;
  });
  const next: PlanSnapshot = { ...base, timeline };
  const msg = rebuildMessage(next);
  return { ...next, outgoing_subject: msg.subject, outgoing_message: msg.body };
}

function makeOvertimePlan(base: PlanSnapshot): PlanSnapshot {
  const cur = getBaseVenue(base);
  const venues = base.venues.map((v) =>
    v.id === cur.id
      ? { ...v, closes_at_min: v.closes_at_min + 30, closes_label: fmtTime(v.closes_at_min + 30) }
      : v
  );
  const next: PlanSnapshot = {
    ...base,
    venues,
    extra_costs: (base.extra_costs || 0) + 200,
  };
  const msg = rebuildMessage(next);
  return { ...next, outgoing_subject: msg.subject, outgoing_message: msg.body };
}

function BrandMark() {
  return (
    <span className="brand-mark" aria-hidden="true">
      <svg width="13" height="13" viewBox="0 0 14 14" fill="none">
        <rect x="1.5" y="1.5" width="11" height="11" rx="2" stroke="currentColor" strokeWidth="1.35" />
        <path d="M5.5 1.5V12.5M5.5 7.5H12.5" stroke="currentColor" strokeWidth="1.25" />
        <circle cx="9" cy="4.5" r="1.2" fill="#ddb775" />
      </svg>
    </span>
  );
}

export function GuidedSim({ onOpenSandbox }: Props) {
  const shellRef = useRef<HTMLDivElement | null>(null);
  const [step, setStep] = useState<Step>("choose");
  const [baseSnapshot, setBaseSnapshot] = useState<PlanSnapshot>(INITIAL_SNAPSHOT);
  const [plan, setPlan] = useState<PlanSnapshot>(INITIAL_SNAPSHOT);
  const [simTimeMin, setSimTimeMin] = useState<number>(17 * 60);
  const [splitRoom, setSplitRoom] = useState(false);

  // Custom event input on "Choose an event" screen
  const [showCustomForm, setShowCustomForm] = useState(false);
  const [customText, setCustomText] = useState("");
  const [buildingCustom, setBuildingCustom] = useState(false);
  const [customError, setCustomError] = useState<string | null>(null);

  // Consult AI for an idea (clearly marked unverified — never auto-graded Brilliant!)
  const [consultingAi, setConsultingAi] = useState(false);
  const [ingeniousIdea, setIngeniousIdea] = useState<IngeniousIdea | null>(null);

  // User's own custom idea input for EVERY problem
  const [userIdeaText, setUserIdeaText] = useState("");
  const [testingUserIdea, setTestingUserIdea] = useState(false);

  // Visible move feedback + Review Moves drawer
  const [moves, setMoves] = useState<MoveLogItem[]>([]);
  const [reviewOpen, setReviewOpen] = useState(false);

  // Tucked under "More"
  const [moreOpen, setMoreOpen] = useState(false);
  const [sfxMuted, setSfxMutedState] = useState(false);
  const [voiceSessionId, setVoiceSessionId] = useState<string | null>(null);
  const live = useGeminiLive(voiceSessionId);

  // Publish state
  const [copied, setCopied] = useState(false);
  const [publishing, setPublishing] = useState(false);
  const [published, setPublished] = useState<{ brief_url?: string; ics_url?: string } | null>(null);

  useEffect(() => {
    api.createSession().then((s) => setVoiceSessionId(s.session_id)).catch(() => {});
  }, []);

  const isPlaying =
    step === "playing_overflow" ||
    step === "playing_split" ||
    step === "playing_bigger" ||
    step === "playing_speaker_clash" ||
    step === "playing_car" ||
    step === "playing_curfew" ||
    step === "playing_success";

  const baseVenue = getBaseVenue(baseSnapshot);
  const biggerVenue = getBiggerVenue(baseSnapshot);
  const activeVenue = getBaseVenue(plan);
  const overflowCount = Math.max(0, baseSnapshot.attendees - baseVenue.capacity);
  const keynoteSlot = baseSnapshot.timeline.find((s) => s.kind === "keynote");
  const keynoteStart = keynoteSlot?.start_min ?? 18 * 60;
  const biggerCostDelta = biggerVenue.cost - baseVenue.cost;
  const closeDiff = baseVenue.closes_at_min - biggerVenue.closes_at_min;

  const totalSpent = activeVenue.cost + (plan.extra_costs || 0);
  const budgetLeft = plan.budget - totalSpent;

  // Smooth playback with automatic pauses at each problem beat
  useEffect(() => {
    if (!isPlaying) return;

    const targetMin =
      step === "playing_overflow"
        ? 17 * 60 + 28 // All inside guests are now visually seated in their chairs!
        : step === "playing_split" || step === "playing_bigger"
        ? 17 * 60 + 30
        : step === "playing_speaker_clash"
        ? keynoteStart + 18
        : step === "playing_car"
        ? keynoteStart + 25
        : step === "playing_curfew"
        ? activeVenue.closes_at_min + 5 // Closing curtain drops right over Q&A!
        : activeVenue.closes_at_min;

    const ratePerSec = step === "playing_success" || step === "playing_curfew" ? 48 : 16;
    let raf = 0;
    let lastTs = performance.now();

    const tick = (now: number) => {
      const dt = Math.min(0.1, (now - lastTs) / 1000);
      lastTs = now;
      let hit = false;
      setSimTimeMin((prev) => {
        const next = prev + dt * ratePerSec;
        if (next >= targetMin) {
          hit = true;
          return targetMin;
        }
        return next;
      });
      if (hit) {
        if (step === "playing_overflow") {
          playClashBuzz();
          setStep("room_choice");
        } else if (step === "playing_split") {
          playClashBuzz();
          setStep("split_result");
        } else if (step === "playing_bigger") {
          playGoodChime();
          setStep("speaker_intro");
        } else if (step === "playing_speaker_clash") {
          playClashBuzz();
          setStep("speaker_choice");
        } else if (step === "playing_car") {
          playClashBuzz();
          setStep("car_result");
        } else if (step === "playing_curfew") {
          playClashBuzz();
          setStep("curfew_choice");
        } else if (step === "playing_success") {
          playVictoryChord();
          setStep("done");
        }
        return;
      }
      raf = requestAnimationFrame(tick);
    };

    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [isPlaying, step, keynoteStart, activeVenue.closes_at_min]);

  const startEvent = (snap: PlanSnapshot) => {
    playCardSnap();
    setBaseSnapshot(snap);
    setPlan(snap);
    setSplitRoom(false);
    setSimTimeMin(17 * 60);
    setMoves([]);
    setIngeniousIdea(null);
    setPublished(null);
    setStep("intro");
  };

  const handleBuildCustom = async () => {
    if (!customText.trim() || buildingCustom) return;
    setBuildingCustom(true);
    setCustomError(null);
    try {
      const data = await postJson<{ snapshot: PlanSnapshot }>("/api/strategy/custom-mission", {
        raw_text: customText.trim(),
        goal: "Solve capacity, speaker timing, and curfew conflicts cleanly",
      });
      startEvent(data.snapshot);
    } catch (e) {
      setCustomError(e instanceof Error ? e.message : String(e));
    } finally {
      setBuildingCustom(false);
    }
  };

  const recordMove = (
    item: Omit<MoveLogItem, "id">,
    before: PlanSnapshot,
    after: PlanSnapshot
  ) => {
    const id = Date.now();
    setMoves((prev) => [...prev, { ...item, id }]);
    if (item.grade !== "Brilliant") {
      postJson<MoveEvaluation>("/api/strategy/evaluate", {
        actor: "user",
        move_summary: item.title,
        before,
        after,
      })
        .then((ev) => {
          setMoves((prev) =>
            prev.map((m) =>
              m.id === id
                ? {
                    ...m,
                    whyText: ev.explanation,
                    tradeoff: ev.tradeoff,
                    uncertainty: ev.uncertainty,
                  }
                : m
            )
          );
        })
        .catch(() => {});
    }
  };

  // Consult Gemini for a genuinely out-of-the-box Brilliant idea!
  const consultAiForIdea = async (problemKind: "seating" | "speaker" | "curfew") => {
    if (consultingAi) return;
    setConsultingAi(true);
    setIngeniousIdea(null);
    try {
      const idea = await postJson<IngeniousIdea>("/api/strategy/ingenious-idea", {
        problem_kind: problemKind,
        snapshot: plan,
      });
      setIngeniousIdea(idea);
      playGoodChime();
    } finally {
      setConsultingAi(false);
    }
  };

  // Evaluate and apply either a user-typed idea OR an AI-suggested idea through the SAME honest grader!
  const testCustomOrAiIdea = async (
    problemKind: "seating" | "speaker" | "curfew",
    ideaLabel: string,
    ideaDetail: string,
    guestNote = ""
  ) => {
    if (!ideaDetail.trim() || testingUserIdea) return;
    setTestingUserIdea(true);
    setIngeniousIdea(null);
    playCardSnap();

    try {
      const ev = await postJson<{
        grade: "Excellent" | "Good" | "Inaccuracy" | "Mistake" | "Blunder";
        symbol: "!!" | "!" | "?!" | "?" | "??";
        solves_problem: boolean;
        cost_delta: number;
        one_line: string;
        why_text: string;
        tradeoff: string;
        uncertainty: string;
      }>("/api/strategy/evaluate-custom-idea", {
        problem_kind: problemKind,
        idea_text: ideaDetail,
        snapshot: plan,
      });

      const retryTarget =
        problemKind === "seating"
          ? "room_choice"
          : problemKind === "speaker"
          ? "speaker_choice"
          : "curfew_choice";

      setMoves((prev) => [
        ...prev,
        {
          id: Date.now(),
          title: ideaLabel,
          grade: ev.grade,
          symbol: ev.symbol,
          oneLine: ev.one_line,
          whyText: ev.why_text,
          tradeoff: ev.tradeoff,
          uncertainty: ev.uncertainty,
          retryStep: retryTarget,
        },
      ]);
      setUserIdeaText("");

      if (!ev.solves_problem) {
        playClashBuzz();
        return; // Keep user right on the choice so they see the honest grade & can retry!
      }

      playGoodChime();
      if (problemKind === "seating") {
        const cur = getBaseVenue(plan);
        const nextVenues = plan.venues.map((v) =>
          v.id === cur.id
            ? {
                ...v,
                name: ideaLabel.slice(0, 34),
                capacity: Math.max(plan.attendees + 10, 75),
                cost: Math.max(0, cur.cost + ev.cost_delta),
              }
            : v
        );
        const next: PlanSnapshot = { ...plan, venues: nextVenues };
        const msg = rebuildMessage(next);
        next.outgoing_subject = msg.subject;
        next.outgoing_message = guestNote ? `${msg.body} ${guestNote}` : msg.body;
        setPlan(next);
        setSplitRoom(false);
        setSimTimeMin(17 * 60);
        setStep("playing_bigger");
      } else if (problemKind === "speaker") {
        const next = makeSwappedTalkWithCurfew(plan);
        next.extra_costs = Math.max(0, (next.extra_costs || 0) + ev.cost_delta);
        if (guestNote) next.outgoing_message = `${next.outgoing_message} ${guestNote}`;
        setPlan(next);
        setSimTimeMin(keynoteStart);
        setStep("playing_curfew");
      } else {
        const next = makeTrimmedWrapPlan(plan);
        next.extra_costs = Math.max(0, (next.extra_costs || 0) + ev.cost_delta);
        if (guestNote) next.outgoing_message = `${next.outgoing_message} ${guestNote}`;
        setPlan(next);
        setSimTimeMin(activeVenue.closes_at_min - 45);
        setStep("playing_success");
      }
    } finally {
      setTestingUserIdea(false);
    }
  };

  const applyIngeniousIdea = (problemKind: "seating" | "speaker" | "curfew") => {
    if (!ingeniousIdea) return;
    testCustomOrAiIdea(
      problemKind,
      `AI Idea: ${ingeniousIdea.title}`,
      `${ingeniousIdea.title}: ${ingeniousIdea.summary} (estimated cost change S$${ingeniousIdea.cost_delta})`,
      ingeniousIdea.guest_note
    );
  };

  // Problem 1 moves
  const trySecondRoom = () => {
    playCardSnap();
    setIngeniousIdea(null);
    const next = makeSecondRoomPlan(baseSnapshot);
    recordMove(
      {
        title: "Open a second room",
        grade: "Mistake",
        symbol: "?",
        oneLine: "Mistake — everyone has a seat, but half the guests can’t see the speaker.",
        whyText: "Why it's a Mistake: you pay S$250 more than the original room while splitting the audience behind a wall.",
        tradeoff: "Zero guests left outside, at the cost of a disconnected Room B.",
        uncertainty: "Audio/video feed between rooms is not yet tested.",
        retryStep: "room_choice",
      },
      baseSnapshot,
      next
    );
    setPlan(next);
    setSplitRoom(true);
    setSimTimeMin(17 * 60);
    setStep("playing_split");
  };

  const tryBiggerRoom = () => {
    playCardSnap();
    setIngeniousIdea(null);
    const next = makeBiggerRoomPlan(baseSnapshot);
    recordMove(
      {
        title: `Switch to ${biggerVenue.name}`,
        grade: "Excellent",
        symbol: "!!",
        oneLine: `Excellent — all ${baseSnapshot.attendees} guests fit together.`,
        whyText: `Why it's Excellent: ${biggerVenue.name} seats ${biggerVenue.capacity} in one room for S$${biggerVenue.cost.toLocaleString()}, staying S$${Math.max(0, baseSnapshot.budget - biggerVenue.cost).toLocaleString()} under your S$${baseSnapshot.budget.toLocaleString()} budget.`,
        tradeoff:
          closeDiff > 0
            ? `Costs S$${biggerCostDelta} more and closes ${closeDiff} minutes earlier (${biggerVenue.closes_label}).`
            : `Costs S$${biggerCostDelta} more, leaving S$${Math.max(0, baseSnapshot.budget - biggerVenue.cost)} left.`,
        uncertainty: biggerVenue.uncertainty || "Saturday evening availability should be confirmed by phone.",
        retryStep: "room_choice",
      },
      baseSnapshot,
      next
    );
    setPlan(next);
    setSplitRoom(false);
    setSimTimeMin(17 * 60);
    setStep("playing_bigger");
  };

  // Problem 2 moves
  const tryExpressCar = () => {
    playCardSnap();
    setIngeniousIdea(null);
    const next = makeExpressCarPlan(plan);
    recordMove(
      {
        title: "Book an express car",
        grade: "Inaccuracy",
        symbol: "?!",
        oneLine: `Inaccuracy — she arrives at ${fmtTime(next.speaker_arrival_min)}, still late for ${fmtTime(keynoteStart)}.`,
        whyText: `Why it's an Inaccuracy: you spend S$120 of your budget, yet the stage still sits empty for ${next.speaker_arrival_min - keynoteStart} minutes.`,
        tradeoff: "Cuts airport travel time, but doesn't actually solve the empty stage.",
        uncertainty: "Expressway traffic and baggage claim can still add delays.",
        retryStep: "speaker_choice",
      },
      plan,
      next
    );
    setPlan(next);
    setSimTimeMin(keynoteStart - 15);
    setStep("playing_car");
  };

  const tryMoveTalk = () => {
    playCardSnap();
    setIngeniousIdea(null);
    const next = makeSwappedTalkWithCurfew(plan);
    recordMove(
      {
        title: `Move talk to ${fmtTime(baseSnapshot.speaker_arrival_min)}`,
        grade: "Excellent",
        symbol: "!!",
        oneLine: `Excellent — talk starts right when ${baseSnapshot.speaker_name} arrives (S$0).`,
        whyText: `Why it's Excellent: swapping demos to ${fmtTime(keynoteStart)} costs S$0 and eliminates the empty stage completely.`,
        tradeoff: "Pushes Q&A later into the evening—watch the closing curfew!",
        uncertainty: "Demo teams need to test HDMI/slides 30 minutes earlier.",
        retryStep: "speaker_choice",
      },
      plan,
      next
    );
    setPlan(next);
    setSimTimeMin(keynoteStart);
    setStep("playing_curfew");
  };

  // Problem 3 moves (Closing Curfew!)
  const tryTrimWrap = () => {
    playCardSnap();
    setIngeniousIdea(null);
    const next = makeTrimmedWrapPlan(plan);
    recordMove(
      {
        title: "Trim Q&A to finish before curfew",
        grade: "Excellent",
        symbol: "!!",
        oneLine: `Excellent — finishes right before ${activeVenue.closes_label} at S$0 extra cost.`,
        whyText: `Why it's Excellent: avoids overtime charges and guarantees a smooth teardown before the ${activeVenue.closes_label} cutoff.`,
        tradeoff: "Shorter formal Q&A by ~20 minutes.",
        uncertainty: "Moderator must keep lightning demos strictly on time.",
        retryStep: "curfew_choice",
      },
      plan,
      next
    );
    setPlan(next);
    setSimTimeMin(activeVenue.closes_at_min - 45);
    setStep("playing_success");
  };

  const tryPayOvertime = () => {
    playCardSnap();
    setIngeniousIdea(null);
    const next = makeOvertimePlan(plan);
    const over = activeVenue.cost + (next.extra_costs || 0) > next.budget;
    recordMove(
      {
        title: "Pay S$200 overtime (+30 min)",
        grade: over ? "Blunder" : "Good",
        symbol: over ? "??" : "!",
        oneLine: over
          ? `Blunder — S$200 overtime pushes you over your S$${next.budget.toLocaleString()} budget.`
          : `Good — keeps the full Q&A while staying S$${(next.budget - (activeVenue.cost + (next.extra_costs || 0))).toLocaleString()} under budget.`,
        whyText: over
          ? `Why it's a Blunder: paying S$200 overtime exceeds your S$${next.budget.toLocaleString()} cap when trimming Q&A was free.`
          : `Why it's Good: you keep the full Q&A buffer, though it uses S$200 of your remaining budget.`,
        tradeoff: "More relaxed wrap-up, costs S$200.",
        uncertainty: "Building security must approve weekend overtime.",
        retryStep: "curfew_choice",
      },
      plan,
      next
    );
    setPlan(next);
    setSimTimeMin(activeVenue.closes_at_min - 45);
    setStep("playing_success");
  };

  const retryFromStep = (target: "room_choice" | "speaker_choice" | "curfew_choice") => {
    playCardSnap();
    setReviewOpen(false);
    setIngeniousIdea(null);
    if (target === "room_choice") {
      setPlan(baseSnapshot);
      setSplitRoom(false);
      setSimTimeMin(17 * 60 + 28);
      setStep("room_choice");
    } else if (target === "speaker_choice") {
      setPlan(makeBiggerRoomPlan(baseSnapshot));
      setSplitRoom(false);
      setSimTimeMin(keynoteStart + 18);
      setStep("speaker_choice");
    } else {
      const p = makeSwappedTalkWithCurfew(makeBiggerRoomPlan(baseSnapshot));
      setPlan(p);
      setSplitRoom(false);
      setSimTimeMin(getBaseVenue(p).closes_at_min + 5);
      setStep("curfew_choice");
    }
  };

  const handlePublish = async () => {
    setPublishing(true);
    try {
      const res = await postJson<{ brief_url?: string; ics_url?: string }>("/api/strategy/publish", {
        snapshot: plan,
      });
      setPublished(res);
      playGoodChime();
    } finally {
      setPublishing(false);
    }
  };

  const lastMove = moves[moves.length - 1] ?? null;
  const sortedSchedule = [...plan.timeline].sort((a, b) => a.start_min - b.start_min);

  // Scoped GSAP transitions between beats, respecting prefers-reduced-motion
  useEffect(() => {
    const root = shellRef.current;
    if (!root) return;

    const mm = gsap.matchMedia();
    mm.add(
      {
        reduceMotion: "(prefers-reduced-motion: reduce)",
        fullMotion: "(prefers-reduced-motion: no-preference)",
      },
      (context) => {
        const reduce = Boolean(context.conditions?.reduceMotion);

        if (step === "choose") {
          gsap.from(".js-choose-lead", {
            opacity: 0,
            y: reduce ? 0 : 10,
            duration: reduce ? 0.16 : 0.34,
            ease: "power3.out",
            clearProps: "transform,opacity",
          });
          gsap.from(".js-choose-sub", {
            opacity: 0,
            y: reduce ? 0 : 8,
            duration: reduce ? 0.16 : 0.3,
            delay: reduce ? 0 : 0.05,
            ease: "power3.out",
            clearProps: "transform,opacity",
          });
          gsap.from(".choose-card", {
            opacity: 0,
            y: reduce ? 0 : 10,
            scale: reduce ? 1 : 0.985,
            duration: reduce ? 0.18 : 0.32,
            delay: reduce ? 0 : 0.08,
            stagger: reduce ? 0 : { amount: 0.1, ease: "power2.out" },
            ease: "power3.out",
            clearProps: "transform,opacity",
          });
          return;
        }

        gsap.from(".guided-headline", {
          opacity: 0,
          y: reduce ? 0 : 6,
          duration: reduce ? 0.14 : 0.24,
          ease: "power3.out",
          clearProps: "transform,opacity",
        });

        const choiceTargets = root.querySelectorAll(
          ".guided-choice-card, .guided-big-btn, .side-assist-col"
        );
        if (choiceTargets.length) {
          gsap.from(choiceTargets, {
            opacity: 0,
            y: reduce ? 0 : 8,
            scale: reduce ? 1 : 0.985,
            duration: reduce ? 0.16 : 0.26,
            stagger: reduce ? 0 : { amount: 0.08, ease: "power2.out" },
            ease: "power3.out",
            clearProps: "transform,opacity",
          });
        }

        if (step === "done") {
          gsap.from(".guided-success-card", {
            opacity: 0,
            y: reduce ? 0 : 10,
            scale: reduce ? 1 : 0.985,
            duration: reduce ? 0.18 : 0.3,
            stagger: reduce ? 0 : 0.06,
            ease: "power3.out",
            clearProps: "transform,opacity",
          });
          gsap.from(".guided-schedule-row", {
            opacity: 0,
            y: reduce ? 0 : 6,
            duration: reduce ? 0.14 : 0.24,
            delay: reduce ? 0 : 0.06,
            stagger: reduce ? 0 : { amount: 0.1, ease: "power2.out" },
            ease: "power3.out",
            clearProps: "transform,opacity",
          });
        }
      },
      shellRef
    );

    return () => mm.revert();
  }, [step]);

  // Crisp entrance for move grade feedback strip when a new move lands
  useEffect(() => {
    const root = shellRef.current;
    if (!root || !lastMove || isPlaying) return;
    const el = root.querySelector(".move-grade-strip");
    if (!el) return;

    const mm = gsap.matchMedia();
    mm.add(
      { reduceMotion: "(prefers-reduced-motion: reduce)", fullMotion: "(prefers-reduced-motion: no-preference)" },
      (context) => {
        const reduce = Boolean(context.conditions?.reduceMotion);
        gsap.from(el, {
          opacity: 0,
          y: reduce ? 0 : 6,
          duration: reduce ? 0.14 : 0.24,
          ease: "power3.out",
          clearProps: "transform,opacity",
        });
      },
      shellRef
    );
    return () => mm.revert();
  }, [lastMove?.id, isPlaying]);

  // Crisp entrance for AI suggestion card when Gemini responds
  useEffect(() => {
    const root = shellRef.current;
    if (!root || !ingeniousIdea) return;
    const el = root.querySelector(".ingenious-card");
    if (!el) return;

    const mm = gsap.matchMedia();
    mm.add(
      { reduceMotion: "(prefers-reduced-motion: reduce)", fullMotion: "(prefers-reduced-motion: no-preference)" },
      (context) => {
        const reduce = Boolean(context.conditions?.reduceMotion);
        gsap.from(el, {
          opacity: 0,
          y: reduce ? 0 : 8,
          scale: reduce ? 1 : 0.985,
          duration: reduce ? 0.14 : 0.25,
          ease: "power3.out",
          clearProps: "transform,opacity",
        });
      },
      shellRef
    );
    return () => mm.revert();
  }, [ingeniousIdea]);

  // Smooth reveal for custom event composer on Choose screen
  useEffect(() => {
    const root = shellRef.current;
    if (!root || !showCustomForm) return;
    const el = root.querySelector(".choose-custom-box");
    if (!el) return;

    const mm = gsap.matchMedia();
    mm.add(
      { reduceMotion: "(prefers-reduced-motion: reduce)", fullMotion: "(prefers-reduced-motion: no-preference)" },
      (context) => {
        const reduce = Boolean(context.conditions?.reduceMotion);
        gsap.from(el, {
          opacity: 0,
          y: reduce ? 0 : 6,
          duration: reduce ? 0.14 : 0.22,
          ease: "power3.out",
          clearProps: "transform,opacity",
        });
      },
      shellRef
    );
    return () => mm.revert();
  }, [showCustomForm]);

  const beatIndex =
    step === "intro" ||
    step === "playing_overflow" ||
    step === "room_choice" ||
    step === "playing_split" ||
    step === "split_result" ||
    step === "playing_bigger"
      ? 1
      : step === "speaker_intro" ||
        step === "playing_speaker_clash" ||
        step === "speaker_choice" ||
        step === "playing_car" ||
        step === "car_result"
      ? 2
      : step === "playing_curfew" || step === "curfew_choice" || step === "playing_success"
      ? 3
      : 4;

  // SCREEN 0: "Choose an event."
  if (step === "choose") {
    return (
      <div className="guided-shell" ref={shellRef}>
        <header className="guided-header">
          <div className="guided-brand">
            <BrandMark />
            MorphDeck
          </div>
          <button className="btn" onClick={() => setMoreOpen(true)}>
            More <ChevronDown size={14} />
          </button>
        </header>

        <div className="choose-wrap">
          <div className="choose-kicker js-choose-lead">Interactive Architectural Event Studio</div>
          <h1 className="choose-title js-choose-lead">Choose an event.</h1>
          <p className="choose-sub js-choose-sub">
            Watch what goes wrong, test a fix (or consult AI for an out-of-the-box idea), and leave
            with a schedule and guest message that work.
          </p>

          <div className="choose-grid">
            <button className="choose-card" onClick={() => startEvent(INITIAL_SNAPSHOT)}>
              <div className="choose-card-top">
                <span className="choose-card-index">01 · SCENARIO</span>
                <span className="choose-card-meta">60 guests · S$2,000</span>
              </div>
              <div className="choose-card-title">Student AI Meetup</div>
              <div className="choose-card-desc">
                60 people are coming. Your room only seats 40, budget is S$2,000, and your keynote
                speaker’s flight is delayed.
              </div>
              <div className="choose-card-cta">Open event &rarr;</div>
            </button>

            <button className="choose-card" onClick={() => startEvent(MISSION_2_SNAPSHOT)}>
              <div className="choose-card-top">
                <span className="choose-card-index">02 · SCENARIO</span>
                <span className="choose-card-meta">100 guests · S$2,400</span>
              </div>
              <div className="choose-card-title">Hackathon Finals</div>
              <div className="choose-card-desc">
                100 hackers are coming. Your room only seats 75, budget is S$2,400, and the lead
                judge arrives late.
              </div>
              <div className="choose-card-cta">Open event &rarr;</div>
            </button>

            <button
              className="choose-card choose-card-custom"
              onClick={() => setShowCustomForm((v) => !v)}
            >
              <div className="choose-card-top">
                <span className="choose-card-index">03 · CUSTOM</span>
                <span className="choose-card-meta">Gemini Live Build</span>
              </div>
              <div className="choose-card-title">
                <Sparkles size={16} style={{ verticalAlign: "-2px", marginRight: 6, color: "var(--brass)" }} />
                Use my own event
              </div>
              <div className="choose-card-desc">
                Paste messy emails or chat messages. Gemini builds the same simple room &amp; choices
                for your event.
              </div>
              <div className="choose-card-cta">{showCustomForm ? "Hide form" : "Paste my event →"}</div>
            </button>
          </div>

          {showCustomForm && (
            <div className="choose-custom-box">
              <textarea
                className="textarea"
                rows={3}
                value={customText}
                onChange={(e) => setCustomText(e.target.value)}
                placeholder="Example: 75 students signed up for our robotics showcase, our room only fits 50, budget is S$1,800, and our guest speaker arrives at 7:30 PM..."
              />
              <div style={{ display: "flex", gap: 8, marginTop: 10, alignItems: "center" }}>
                <button
                  className="btn btn-ink"
                  disabled={buildingCustom || !customText.trim()}
                  onClick={handleBuildCustom}
                >
                  <Sparkles size={14} />
                  {buildingCustom ? "Building your room…" : "Start my event"}
                </button>
                {customError && <span style={{ color: "var(--blunder)", fontSize: 12.5 }}>{customError}</span>}
              </div>
            </div>
          )}
        </div>

        {moreOpen && (
          <div className="popover-backdrop" onClick={() => setMoreOpen(false)}>
            <aside className="drawer-panel" onClick={(e) => e.stopPropagation()}>
              <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: 14 }}>
                <h3>More</h3>
                <button className="btn" onClick={() => setMoreOpen(false)}>Close</button>
              </div>
              <div className="venue-row" style={{ display: "flex", marginTop: 0 }}>
                <div>
                  <strong style={{ display: "block", fontSize: 13 }}>Advanced: Full Sandbox</strong>
                  <span style={{ fontSize: 12, color: "var(--muted)" }}>
                    Draggable timeline, Tactical Cards &amp; custom disruptions
                  </span>
                </div>
                <button
                  className="btn btn-ink"
                  onClick={() => {
                    setMoreOpen(false);
                    onOpenSandbox();
                  }}
                >
                  <Sliders size={14} /> Open
                </button>
              </div>
            </aside>
          </div>
        )}
      </div>
    );
  }

  const headline = (() => {
    switch (step) {
      case "intro":
      case "playing_overflow":
        return `${baseSnapshot.attendees} people are coming. Your room only seats ${baseVenue.capacity}.`;
      case "room_choice":
        return `${overflowCount} guests need seats. How do you fix it?`;
      case "playing_split":
        return "Trying a second room…";
      case "split_result":
        return "Everyone has a seat, but half the guests can’t see the speaker.";
      case "playing_bigger":
        return `Moving everyone to ${activeVenue.name}…`;
      case "speaker_intro":
      case "playing_speaker_clash":
        return `${baseSnapshot.speaker_name} arrives at ${fmtTime(baseSnapshot.speaker_arrival_min)}, but the talk starts at ${fmtTime(keynoteStart)}.`;
      case "speaker_choice":
        return `It’s ${fmtTime(keynoteStart)} and the stage is empty. What do you change?`;
      case "playing_car":
        return "Testing an express airport car…";
      case "car_result":
        return "She arrives faster, but the stage is still empty when the talk starts.";
      case "playing_curfew":
        return "Checking the rest of the evening…";
      case "curfew_choice":
        return `${activeVenue.name} closes at ${activeVenue.closes_label}, cutting off your Q&A. How do you wrap up?`;
      case "playing_success":
        return "Running your finished plan…";
      case "done":
        return `Your plan works. All ${baseSnapshot.attendees} guests are seated, the talk starts on time, and you beat the curfew.`;
    }
  })();

  const biggerTradeoff =
    closeDiff > 0
      ? `Costs S$${biggerCostDelta} more, but closes ${closeDiff} minutes earlier (${biggerVenue.closes_label}).`
      : biggerCostDelta > 0
      ? `Costs S$${biggerCostDelta} more (S$${biggerVenue.cost.toLocaleString()} total), seats all ${baseSnapshot.attendees} together.`
      : `Fits all ${baseSnapshot.attendees} guests together in one room.`;

  const activeProblemKind: "seating" | "speaker" | "curfew" | null =
    step === "room_choice"
      ? "seating"
      : step === "speaker_choice"
      ? "speaker"
      : step === "curfew_choice"
      ? "curfew"
      : null;

  return (
    <div className="guided-shell" ref={shellRef}>
      {/* ARCHITECTURAL HEADER WITH 3-BEAT RAIL & CLEAR BUDGET PILL */}
      <header className="guided-header">
        <div style={{ display: "flex", alignItems: "center", gap: 10 }}>
          <div className="guided-brand">
            <BrandMark />
            MorphDeck
          </div>
          <span className="header-divider" aria-hidden="true" />
          <button className="quiet-link" onClick={() => setStep("choose")}>
            <ArrowLeft size={13} /> Choose an event
          </button>
        </div>

        <nav className="step-rail" aria-label="Simulation progress">
          <span className={`step-rail-node ${beatIndex === 1 ? "active" : beatIndex > 1 ? "done" : ""}`}>
            01 Seating
          </span>
          <span className="step-rail-sep">/</span>
          <span className={`step-rail-node ${beatIndex === 2 ? "active" : beatIndex > 2 ? "done" : ""}`}>
            02 Speaker
          </span>
          <span className="step-rail-sep">/</span>
          <span className={`step-rail-node ${beatIndex === 3 ? "active" : beatIndex > 3 ? "done" : ""}`}>
            03 Curfew
          </span>
        </nav>

        <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
          <div className={`budget-clarity-pill ${budgetLeft < 0 ? "over" : ""}`}>
            Budget: <strong>S${totalSpent.toLocaleString()}</strong> / S${plan.budget.toLocaleString()}
            <span>
              {budgetLeft >= 0
                ? ` (S$${budgetLeft.toLocaleString()} left)`
                : ` (S$${Math.abs(budgetLeft).toLocaleString()} over!)`}
            </span>
          </div>
          <button className="btn" onClick={() => setMoreOpen(true)}>
            More <ChevronDown size={14} />
          </button>
        </div>
      </header>

      {/* ONE SENTENCE PROBLEM HEADLINE */}
      <h1 className="guided-headline">{headline}</h1>

      {/* MAIN VIEW */}
      {step !== "done" ? (
        <>
          <div className="guided-canvas-wrap">
            <div className="guided-canvas-inner">
              <VenueSimCanvas
                plan={plan}
                ghostPlan={null}
                simTimeMin={simTimeMin}
                isPlaying={isPlaying}
                splitRoom={splitRoom}
                onClickVenue={() => {}}
                onClickEntrance={() => {}}
                onClickStage={() => {}}
              />
            </div>
          </div>

          {/* VISIBLE CHESS-STYLE FEEDBACK + EXPLANATION OF WHY (Never hidden in More!) */}
          {lastMove && !isPlaying && (
            <div className={`move-grade-strip tone-${lastMove.grade}`}>
              <div style={{ display: "flex", alignItems: "flex-start", gap: 10 }}>
                <span className={`grade-chip grade-${lastMove.grade === "Brilliant" ? "Excellent" : lastMove.grade}`}>
                  {lastMove.symbol} {lastMove.grade}
                </span>
                <div>
                  <div className="move-grade-text">{lastMove.oneLine}</div>
                  <div className="move-why-line">{lastMove.whyText}</div>
                </div>
              </div>
              <button className="quiet-link" style={{ flexShrink: 0 }} onClick={() => setReviewOpen(true)}>
                <History size={13} /> Review moves ({moves.length})
              </button>
            </div>
          )}

          {/* AI SUGGESTION CARD (Honest disclaimer — never auto-labeled Brilliant!) */}
          {ingeniousIdea && activeProblemKind && (
            <div className="ingenious-card">
              <div style={{ flex: 1 }}>
                <div style={{ display: "flex", alignItems: "center", gap: 7, marginBottom: 4, flexWrap: "wrap" }}>
                  <span className="grade-chip grade-Inaccuracy">AI Suggestion (May have blind spots)</span>
                  <strong style={{ fontSize: 15 }}>{ingeniousIdea.title}</strong>
                  <span style={{ fontFamily: "var(--font-mono)", fontSize: 12, color: "var(--muted)" }}>
                    {ingeniousIdea.cost_delta === 0
                      ? "Est. S$0 extra"
                      : ingeniousIdea.cost_delta > 0
                      ? `Est. +S$${ingeniousIdea.cost_delta}`
                      : `Est. saves S$${Math.abs(ingeniousIdea.cost_delta)}`}
                  </span>
                </div>
                <div style={{ fontSize: 13.5, color: "var(--ink)" }}>{ingeniousIdea.summary}</div>
                <div style={{ fontSize: 12, color: "var(--muted)", marginTop: 4 }}>
                  <strong>Tradeoff:</strong> {ingeniousIdea.tradeoff} &bull;{" "}
                  <strong>Uncertain:</strong> {ingeniousIdea.uncertainty}
                </div>
              </div>
              <div style={{ display: "flex", gap: 6, flexShrink: 0 }}>
                <button
                  className="btn btn-ink"
                  disabled={testingUserIdea}
                  onClick={() => applyIngeniousIdea(activeProblemKind)}
                >
                  {testingUserIdea ? "Grading…" : "Test & grade this idea"}
                </button>
                <button className="btn" onClick={() => setIngeniousIdea(null)}>
                  Dismiss
                </button>
              </div>
            </div>
          )}

          {/* LIVE VOICE TRANSCRIPT (BOTH WHAT YOU SAY AND WHAT MORPHDECK RESPONDS!) */}
          {(live.connected || live.userTranscript || live.modelTranscript) && (
            <div className="voice-transcript-box">
              <div className="vt-row">
                <span className="vt-label">
                  {live.connected && <span className="live-pulse-dot" aria-hidden="true" />}
                  You:
                </span>
                <span>{live.userTranscript || (live.connected ? "Listening… speak naturally" : "—")}</span>
              </div>
              <div className="vt-row">
                <span className="vt-label ai">MorphDeck:</span>
                <span>{live.modelTranscript || (live.connecting ? "Connecting…" : "—")}</span>
              </div>
            </div>
          )}

          {/* CHOICES / NEXT ACTION DIRECTLY UNDER THE BOARD */}
          <div className="guided-action-bar">
            {step === "intro" && (
              <button
                className="guided-big-btn"
                onClick={() => {
                  playCardSnap();
                  setSimTimeMin(17 * 60);
                  setStep("playing_overflow");
                }}
              >
                <Play size={18} /> See what happens
              </button>
            )}

            {step === "room_choice" && (
              <div className="choice-row-with-voice">
                <div className="guided-choices">
                  <button className="guided-choice-card" onClick={tryBiggerRoom}>
                    <div className="choice-head-row">
                      <div className="guided-choice-title">Find a bigger room</div>
                      <span className="choice-key">OPT A</span>
                    </div>
                    <div className="guided-choice-fix">{biggerTradeoff}</div>
                  </button>
                  <button className="guided-choice-card" onClick={trySecondRoom}>
                    <div className="choice-head-row">
                      <div className="guided-choice-title">Open a second room</div>
                      <span className="choice-key">OPT B</span>
                    </div>
                    <div className="guided-choice-fix">
                      Costs S$250 more, and splits guests across two rooms.
                    </div>
                  </button>
                </div>
                <div className="side-assist-col">
                  <button
                    className="consult-ai-btn"
                    disabled={consultingAi}
                    onClick={() => consultAiForIdea("seating")}
                  >
                    <Lightbulb size={14} />
                    {consultingAi ? "Thinking…" : "Consult AI for a creative idea"}
                  </button>
                  <button
                    className={`quiet-voice-link ${live.connected ? "active" : ""}`}
                    onClick={live.connected ? live.disconnect : live.connect}
                  >
                    {live.connected ? <MicOff size={14} /> : <Mic size={14} />}
                    {live.connecting ? "Connecting…" : live.connected ? "Stop voice" : "Ask by voice"}
                  </button>
                </div>
              </div>
            )}

            {step === "split_result" && (
              <div style={{ display: "flex", alignItems: "center", gap: 14 }}>
                <button className="guided-big-btn" onClick={() => retryFromStep("room_choice")}>
                  <RotateCcw size={18} /> Try again
                </button>
                <button
                  className={`quiet-voice-link ${live.connected ? "active" : ""}`}
                  onClick={live.connected ? live.disconnect : live.connect}
                >
                  {live.connected ? <MicOff size={14} /> : <Mic size={14} />}
                  {live.connected ? "Stop voice" : "Ask by voice"}
                </button>
              </div>
            )}

            {step === "speaker_intro" && (
              <button
                className="guided-big-btn"
                onClick={() => {
                  playCardSnap();
                  setSimTimeMin(keynoteStart - 15);
                  setStep("playing_speaker_clash");
                }}
              >
                <Play size={18} /> See what happens
              </button>
            )}

            {step === "speaker_choice" && (
              <div className="choice-row-with-voice">
                <div className="guided-choices">
                  <button className="guided-choice-card" onClick={tryMoveTalk}>
                    <div className="choice-head-row">
                      <div className="guided-choice-title">
                        Move talk to {fmtTime(baseSnapshot.speaker_arrival_min)}
                      </div>
                      <span className="choice-key">OPT A</span>
                    </div>
                    <div className="guided-choice-fix">
                      Costs S$0, but student demos go first at {fmtTime(keynoteStart)}.
                    </div>
                  </button>
                  <button className="guided-choice-card" onClick={tryExpressCar}>
                    <div className="choice-head-row">
                      <div className="guided-choice-title">Book an express car</div>
                      <span className="choice-key">OPT B</span>
                    </div>
                    <div className="guided-choice-fix">
                      Costs S$120 more, and she still arrives late after {fmtTime(keynoteStart)}.
                    </div>
                  </button>
                </div>
                <div className="side-assist-col">
                  <button
                    className="consult-ai-btn"
                    disabled={consultingAi}
                    onClick={() => consultAiForIdea("speaker")}
                  >
                    <Lightbulb size={14} />
                    {consultingAi ? "Thinking…" : "Consult AI for a creative idea"}
                  </button>
                  <button
                    className={`quiet-voice-link ${live.connected ? "active" : ""}`}
                    onClick={live.connected ? live.disconnect : live.connect}
                  >
                    {live.connected ? <MicOff size={14} /> : <Mic size={14} />}
                    {live.connecting ? "Connecting…" : live.connected ? "Stop voice" : "Ask by voice"}
                  </button>
                </div>
              </div>
            )}

            {step === "car_result" && (
              <div style={{ display: "flex", alignItems: "center", gap: 14 }}>
                <button className="guided-big-btn" onClick={() => retryFromStep("speaker_choice")}>
                  <RotateCcw size={18} /> Try again
                </button>
                <button
                  className={`quiet-voice-link ${live.connected ? "active" : ""}`}
                  onClick={live.connected ? live.disconnect : live.connect}
                >
                  {live.connected ? <MicOff size={14} /> : <Mic size={14} />}
                  {live.connected ? "Stop voice" : "Ask by voice"}
                </button>
              </div>
            )}

            {step === "curfew_choice" && (
              <div className="choice-row-with-voice">
                <div className="guided-choices">
                  <button className="guided-choice-card" onClick={tryTrimWrap}>
                    <div className="choice-head-row">
                      <div className="guided-choice-title">End Q&amp;A 20 min earlier</div>
                      <span className="choice-key">OPT A</span>
                    </div>
                    <div className="guided-choice-fix">
                      Costs S$0, and guarantees clean teardown before {activeVenue.closes_label}.
                    </div>
                  </button>
                  <button className="guided-choice-card" onClick={tryPayOvertime}>
                    <div className="choice-head-row">
                      <div className="guided-choice-title">Pay overtime (+30 min)</div>
                      <span className="choice-key">OPT B</span>
                    </div>
                    <div className="guided-choice-fix">
                      Costs S$200 more, keeps the full Q&amp;A window open.
                    </div>
                  </button>
                </div>
                <div className="side-assist-col">
                  <button
                    className="consult-ai-btn"
                    disabled={consultingAi}
                    onClick={() => consultAiForIdea("curfew")}
                  >
                    <Lightbulb size={14} />
                    {consultingAi ? "Thinking…" : "Consult AI for a creative idea"}
                  </button>
                  <button
                    className={`quiet-voice-link ${live.connected ? "active" : ""}`}
                    onClick={live.connected ? live.disconnect : live.connect}
                  >
                    {live.connected ? <MicOff size={14} /> : <Mic size={14} />}
                    {live.connecting ? "Connecting…" : live.connected ? "Stop voice" : "Ask by voice"}
                  </button>
                </div>
              </div>
            )}

            {isPlaying && (
              <div className="guided-playing-note">
                <span className="live-pulse-dot" aria-hidden="true" />
                Watching {fmtTime(Math.round(simTimeMin))}…
              </div>
            )}
          </div>

          {/* USER'S OWN CUSTOM IDEA INPUT FOR EVERY ACTIVE PROBLEM */}
          {activeProblemKind && !isPlaying && (
            <div className="custom-idea-bar">
              <input
                className="input"
                style={{ flex: 1 }}
                value={userIdeaText}
                onChange={(e) => setUserIdeaText(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === "Enter" && userIdeaText.trim()) {
                    testCustomOrAiIdea(activeProblemKind, `Your idea: ${userIdeaText.trim().slice(0, 42)}`, userIdeaText.trim());
                  }
                }}
                placeholder={
                  activeProblemKind === "seating"
                    ? "Or type your own fix (e.g. 'Borrow NUS lecture hall for free' or 'Squeeze 60 into 40 seats')…"
                    : activeProblemKind === "speaker"
                    ? "Or type your own fix (e.g. 'Stream her on Zoom from the airport' or 'Start demos early')…"
                    : "Or type your own fix (e.g. 'Move informal Q&A to the café downstairs after 9:15 PM')…"
                }
              />
              <button
                className="btn btn-ink"
                disabled={testingUserIdea || !userIdeaText.trim()}
                onClick={() =>
                  testCustomOrAiIdea(
                    activeProblemKind,
                    `Your idea: ${userIdeaText.trim().slice(0, 42)}`,
                    userIdeaText.trim()
                  )
                }
              >
                {testingUserIdea ? "Grading…" : "Try my idea"}
              </button>
            </div>
          )}
        </>
      ) : (
        /* FINAL WORKING PLAN */
        <>
          {lastMove && (
            <div className={`move-grade-strip tone-${lastMove.grade}`}>
              <div style={{ display: "flex", alignItems: "flex-start", gap: 10 }}>
                <span className={`grade-chip grade-${lastMove.grade === "Brilliant" ? "Excellent" : lastMove.grade}`}>
                  {lastMove.symbol} {lastMove.grade}
                </span>
                <div>
                  <div className="move-grade-text">{lastMove.oneLine}</div>
                  <div className="move-why-line">{lastMove.whyText}</div>
                </div>
              </div>
              <button className="quiet-link" onClick={() => setReviewOpen(true)}>
                <History size={13} /> Review moves ({moves.length})
              </button>
            </div>
          )}

          <div className="guided-success-grid">
            <div className="guided-success-card">
              <div className="guided-card-kicker">
                REVISED SCHEDULE &bull; {activeVenue.name.toUpperCase()} (S$
                {totalSpent.toLocaleString()} / S${plan.budget.toLocaleString()})
              </div>
              <div className="guided-schedule-list">
                {sortedSchedule.map((s) => (
                  <div key={s.id} className="guided-schedule-row">
                    <span className="guided-time">{fmtTime(s.start_min)}</span>
                    <span className="guided-slot-name">{s.title}</span>
                  </div>
                ))}
              </div>
            </div>

            <div className="guided-success-card">
              <div className="guided-card-kicker">MESSAGE TO SEND GUESTS</div>
              <textarea
                className="textarea"
                rows={5}
                value={plan.outgoing_message}
                onChange={(e) => setPlan({ ...plan, outgoing_message: e.target.value })}
              />
              <div style={{ display: "flex", gap: 8, flexWrap: "wrap", marginTop: 12 }}>
                <button
                  className="btn btn-ink"
                  onClick={() => {
                    navigator.clipboard?.writeText(plan.outgoing_message);
                    setCopied(true);
                    setTimeout(() => setCopied(false), 2000);
                  }}
                >
                  {copied ? <Check size={14} /> : <Copy size={14} />}
                  {copied ? "Copied!" : "Copy message"}
                </button>
                <button className="btn btn-teal" disabled={publishing} onClick={handlePublish}>
                  <ExternalLink size={14} />
                  {publishing ? "Publishing…" : "Publish live page & .ics"}
                </button>
                <button className="btn" onClick={() => setStep("choose")}>
                  Choose another event
                </button>
              </div>
              {published?.brief_url && (
                <div style={{ display: "flex", gap: 8, marginTop: 10, flexWrap: "wrap" }}>
                  <a className="btn" href={published.brief_url} target="_blank" rel="noreferrer">
                    <ExternalLink size={13} /> Open published page
                  </a>
                  {published.ics_url && (
                    <a className="btn" href={published.ics_url}>
                      <Calendar size={13} /> Download .ics invite
                    </a>
                  )}
                </div>
              )}
            </div>
          </div>
        </>
      )}

      {/* REVIEW MOVES DRAWER */}
      {reviewOpen && (
        <div className="popover-backdrop" onClick={() => setReviewOpen(false)}>
          <aside className="drawer-panel" onClick={(e) => e.stopPropagation()}>
            <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: 14 }}>
              <h3>Review Moves</h3>
              <button className="btn" onClick={() => setReviewOpen(false)}>Close</button>
            </div>
            <div style={{ display: "flex", flexDirection: "column", gap: 12 }}>
              {moves.map((m, idx) => (
                <div key={m.id} className="venue-row" style={{ display: "block", marginTop: 0 }}>
                  <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 8 }}>
                    <strong style={{ fontSize: 13.5 }}>
                      {idx + 1}. {m.title}
                    </strong>
                    <span className={`grade-chip grade-${m.grade === "Brilliant" ? "Excellent" : m.grade}`}>
                      {m.symbol} {m.grade}
                    </span>
                  </div>
                  <div style={{ fontSize: 12.5, color: "var(--ink)", marginTop: 6 }}>{m.whyText}</div>
                  <div style={{ fontSize: 12, color: "var(--muted)", marginTop: 4 }}>
                    <strong>Tradeoff:</strong> {m.tradeoff}
                  </div>
                  <div style={{ fontSize: 11.5, color: "var(--faint)", marginTop: 3 }}>
                    <strong>Uncertain:</strong> {m.uncertainty}
                  </div>
                  <button
                    className="btn"
                    style={{ marginTop: 8, padding: "4px 10px", fontSize: 12 }}
                    onClick={() => retryFromStep(m.retryStep)}
                  >
                    <RotateCcw size={12} /> Retry this decision
                  </button>
                </div>
              ))}
            </div>
          </aside>
        </div>
      )}

      {/* MORE DRAWER */}
      {moreOpen && (
        <div className="popover-backdrop" onClick={() => setMoreOpen(false)}>
          <aside className="drawer-panel" onClick={(e) => e.stopPropagation()}>
            <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: 14 }}>
              <h3>More</h3>
              <button className="btn" onClick={() => setMoreOpen(false)}>Close</button>
            </div>

            <div style={{ display: "flex", flexDirection: "column", gap: 14 }}>
              <div className="venue-row" style={{ display: "flex", marginTop: 0 }}>
                <div>
                  <strong style={{ display: "block", fontSize: 13 }}>Sound Effects</strong>
                  <span style={{ fontSize: 12, color: "var(--muted)" }}>
                    {sfxMuted ? "Muted" : "On"}
                  </span>
                </div>
                <button
                  className="btn"
                  onClick={() => {
                    const next = !sfxMuted;
                    setSfxMutedState(next);
                    setSfxMuted(next);
                  }}
                >
                  {sfxMuted ? <VolumeX size={14} /> : <Volume2 size={14} />}
                  {sfxMuted ? "Unmute" : "Mute"}
                </button>
              </div>

              <div className="venue-row" style={{ display: "flex", marginTop: 0 }}>
                <div>
                  <strong style={{ display: "block", fontSize: 13 }}>Advanced: Full Sandbox</strong>
                  <span style={{ fontSize: 12, color: "var(--muted)" }}>
                    Drag timeline, Tactical Cards &amp; custom disruptions
                  </span>
                </div>
                <button
                  className="btn btn-ink"
                  onClick={() => {
                    setMoreOpen(false);
                    onOpenSandbox();
                  }}
                >
                  <Sliders size={14} /> Open
                </button>
              </div>

              <div>
                <strong style={{ display: "block", fontSize: 13, marginBottom: 6 }}>Original Sources</strong>
                {RAW_SOURCES.map((s) => (
                  <div key={s.title} className="venue-row" style={{ display: "block", marginTop: 6 }}>
                    <strong style={{ display: "block", fontSize: 12.5 }}>{s.title}</strong>
                    <div style={{ fontSize: 12, color: "var(--muted)" }}>{s.body}</div>
                  </div>
                ))}
              </div>
            </div>
          </aside>
        </div>
      )}
    </div>
  );
}
