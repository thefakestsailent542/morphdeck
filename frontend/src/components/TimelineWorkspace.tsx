import { useRef, useState } from "react";
import { Check, ChevronDown, ChevronUp, Pause, Play, RotateCcw, X } from "lucide-react";
import {
  auditPlanLocal,
  fmtTime,
  type MoveEvaluation,
  type PlanSnapshot,
  type TimelineSlot,
} from "../strategyData";

const AXIS_START = 16 * 60 + 30; // 4:30 PM (990)
const AXIS_END = 23 * 60;        // 11:00 PM (1380)
const AXIS_SPAN = AXIS_END - AXIS_START; // 390 min
const SNAP_MIN = 15;

interface Props {
  plan: PlanSnapshot;
  ghostPlan: PlanSnapshot | null;
  ghostLabel: string | null;
  lastEval: MoveEvaluation | null;
  affectedSlotId: string | null;
  evaluating: boolean;
  simTimeMin: number;
  isPlaying: boolean;
  simSpeed: 1 | 4;
  onTogglePlay: () => void;
  onRewind: () => void;
  onToggleSpeed: () => void;
  onScrubTime: (minutes: number) => void;
  onCommitTimeline: (nextTimeline: TimelineSlot[], label: string, movedSlotId: string) => void;
  onApplyGhost: () => void;
  onCancelGhost: () => void;
  onDismissFeedback: () => void;
}

function pct(minutes: number): number {
  return Math.max(0, Math.min(100, ((minutes - AXIS_START) / AXIS_SPAN) * 100));
}

function snap(minutes: number): number {
  return Math.round(minutes / SNAP_MIN) * SNAP_MIN;
}

function fmtShortRange(start: number, dur: number): string {
  const s = fmtTime(start).replace(" PM", "").replace(" AM", "");
  const e = fmtTime(start + dur);
  return `${s}–${e}`;
}

export function TimelineWorkspace({
  plan,
  ghostPlan,
  ghostLabel,
  lastEval,
  affectedSlotId,
  evaluating,
  simTimeMin,
  isPlaying,
  simSpeed,
  onTogglePlay,
  onRewind,
  onToggleSpeed,
  onScrubTime,
  onCommitTimeline,
  onApplyGhost,
  onCancelGhost,
  onDismissFeedback,
}: Props) {
  const trackRef = useRef<HTMLDivElement | null>(null);
  const [scrubbing, setScrubbing] = useState(false);
  const [dragState, setDragState] = useState<{
    slotId: string;
    mode: "move" | "resize";
    originX: number;
    origStart: number;
    origDur: number;
    curStart: number;
    curDur: number;
  } | null>(null);
  const [expandedWhy, setExpandedWhy] = useState(false);

  // Merge live drag preview into timeline so conflicts & overlaps preview in real time
  const displayTimeline = plan.timeline.map((s) =>
    dragState && dragState.slotId === s.id
      ? { ...s, start_min: dragState.curStart, duration_min: dragState.curDur }
      : s
  );

  const previewSnapshot: PlanSnapshot = { ...plan, timeline: displayTimeline };
  const audit = auditPlanLocal(previewSnapshot);
  const activeVenue = ghostPlan
    ? ghostPlan.venues.find((v) => v.id === ghostPlan.selected_venue_id) || audit.venue
    : audit.venue;

  // Detect live overlaps across displayTimeline
  const overlapMap = new Map<string, string>();
  const sorted = [...displayTimeline].sort((a, b) => a.start_min - b.start_min);
  for (let i = 0; i < sorted.length - 1; i++) {
    const a = sorted[i];
    const b = sorted[i + 1];
    if (a.start_min + a.duration_min > b.start_min) {
      overlapMap.set(a.id, `Overlaps ${b.title}`);
      overlapMap.set(b.id, `Overlaps ${a.title}`);
    }
  }

  const scrubFromClientX = (clientX: number) => {
    if (!trackRef.current) return;
    const rect = trackRef.current.getBoundingClientRect();
    if (!rect.width) return;
    const ratio = Math.max(0, Math.min(1, (clientX - rect.left) / rect.width));
    const targetMin = Math.round(AXIS_START + ratio * AXIS_SPAN);
    onScrubTime(targetMin);
  };

  const startScrub = (e: React.PointerEvent) => {
    e.stopPropagation();
    (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
    setScrubbing(true);
    scrubFromClientX(e.clientX);
  };

  const startPointer = (
    e: React.PointerEvent,
    slot: TimelineSlot,
    mode: "move" | "resize"
  ) => {
    e.stopPropagation();
    (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
    setDragState({
      slotId: slot.id,
      mode,
      originX: e.clientX,
      origStart: slot.start_min,
      origDur: slot.duration_min,
      curStart: slot.start_min,
      curDur: slot.duration_min,
    });
  };

  const onPointerMove = (e: React.PointerEvent) => {
    if (scrubbing) {
      scrubFromClientX(e.clientX);
      return;
    }
    if (!dragState || !trackRef.current) return;
    const width = trackRef.current.getBoundingClientRect().width;
    if (!width) return;
    const deltaMin = ((e.clientX - dragState.originX) / width) * AXIS_SPAN;

    if (dragState.mode === "move") {
      const nextStart = Math.max(
        AXIS_START,
        Math.min(AXIS_END - dragState.origDur, snap(dragState.origStart + deltaMin))
      );
      setDragState({ ...dragState, curStart: nextStart });
    } else {
      const nextDur = Math.max(
        15,
        Math.min(180, Math.min(AXIS_END - dragState.origStart, snap(dragState.origDur + deltaMin)))
      );
      setDragState({ ...dragState, curDur: nextDur });
    }
  };

  const onPointerUp = () => {
    if (scrubbing) {
      setScrubbing(false);
      return;
    }
    if (!dragState) return;
    const changed =
      dragState.curStart !== dragState.origStart || dragState.curDur !== dragState.origDur;
    const slot = plan.timeline.find((s) => s.id === dragState.slotId);
    const nextTimeline = displayTimeline;
    const mode = dragState.mode;
    const curStart = dragState.curStart;
    const curDur = dragState.curDur;
    setDragState(null);

    if (changed && slot) {
      setExpandedWhy(false);
      const label =
        mode === "move"
          ? `Moved '${slot.title}' to ${fmtTime(curStart)}`
          : `Resized '${slot.title}' to ${curDur} min`;
      onCommitTimeline(nextTimeline, label, slot.id);
    }
  };

  // Half-hour grid ticks 5:00 PM .. 11:00 PM
  const ticks: number[] = [];
  for (let m = 17 * 60; m <= AXIS_END; m += 30) ticks.push(m);

  const arrivalLeft = pct(plan.speaker_arrival_min);
  const closeLeft = pct(activeVenue.closes_at_min);
  const playheadLeft = pct(simTimeMin);

  return (
    <section className="timeline-stage">
      {/* Floating Ghost Move Preview Bar (anchored cleanly above the timeline dock so it never causes scroll) */}
      {ghostPlan && ghostLabel && (
        <div className="ghost-bar">
          <div style={{ display: "flex", alignItems: "center", gap: 6, flexWrap: "wrap" }}>
            <strong style={{ color: "var(--inaccuracy)" }}>Ghost Preview:</strong>
            <span>{ghostLabel}</span>
            <span style={{ color: "var(--muted)", fontSize: 12 }}>
              (Dashed outline shows proposed change)
            </span>
          </div>
          <div style={{ display: "flex", gap: 6, flexShrink: 0 }}>
            <button className="btn btn-ink" onClick={onApplyGhost}>
              <Check size={13} /> Apply
            </button>
            <button className="btn" onClick={onCancelGhost}>
              Cancel
            </button>
          </div>
        </div>
      )}

      <div className="timeline-dock-body">
        {/* LEFT PLAYBACK CLUSTER */}
        <div className="playback-cluster">
          <div className="sim-clock-row">
            <span className={`sim-dot ${isPlaying ? "playing" : ""}`} />
            <span className="sim-clock">{fmtTime(Math.floor(simTimeMin))}</span>
          </div>

          <button
            className={`btn btn-play ${isPlaying ? "playing" : ""}`}
            onClick={onTogglePlay}
            title={isPlaying ? "Pause simulation" : "Play simulation"}
          >
            {isPlaying ? <Pause size={15} /> : <Play size={15} />}
            {isPlaying ? "Pause" : "Play"}
          </button>

          <div className="playback-subrow">
            <button
              className="btn btn-compact"
              onClick={onRewind}
              title="Rewind to 5:00 PM"
            >
              <RotateCcw size={12} /> Rewind
            </button>
            <button
              className={`btn btn-compact speed-btn ${simSpeed === 4 ? "fast" : ""}`}
              onClick={onToggleSpeed}
              title="Toggle playback speed (1x / 4x)"
            >
              {simSpeed}x
            </button>
          </div>

          <div className="playback-meta">
            {evaluating ? (
              <span>Analyzing move…</span>
            ) : (
              <span>
                Ends <strong>{fmtTime(audit.lastEnd)}</strong> &bull; Close {activeVenue.closes_label}
              </span>
            )}
          </div>
        </div>

        {/* RIGHT PROPORTIONAL TIME AXIS & SCRUBBER */}
        <div
          className="axis-wrap"
          ref={trackRef}
          onPointerMove={onPointerMove}
          onPointerUp={onPointerUp}
        >
          {/* Clickable / Draggable Time Axis Header */}
          <div
            className={`axis-header ${scrubbing ? "scrubbing" : ""}`}
            onPointerDown={startScrub}
            title="Click or drag anywhere on the time ruler to scrub simulation time"
          >
            {ticks
              .filter((m) => m % 60 === 0)
              .map((m) => (
                <div key={m} className="axis-tick" style={{ left: `${pct(m)}%` }}>
                  {fmtTime(m)}
                </div>
              ))}

            {/* Playhead Scrub Cap */}
            <div
              className="playhead-cap"
              style={{ left: `${playheadLeft}%` }}
              onPointerDown={startScrub}
            />
          </div>

          {/* Live Vertical Playhead Needle */}
          <div className="playhead-needle" style={{ left: `${playheadLeft}%` }} />

          {/* Grid, Markers & Compact Proportional Event Lanes */}
          <div className="axis-body">
            {ticks.map((m) => (
              <div
                key={m}
                className={`grid-line ${m % 60 === 0 ? "hour" : ""}`}
                style={{ left: `${pct(m)}%` }}
              />
            ))}

            {/* Venue Closing Shaded Region */}
            <div className="closed-zone" style={{ left: `${closeLeft}%`, right: 0 }}>
              <div className="marker-tag closing" style={{ left: 0 }}>
                Closes {activeVenue.closes_label}
              </div>
            </div>

            {/* Speaker Arrival Marker */}
            <div className="marker-line arrival" style={{ left: `${arrivalLeft}%` }}>
              <div className="marker-tag arrival">
                ✈ {plan.speaker_name.split(" ").slice(0, 2).join(" ")} {fmtTime(plan.speaker_arrival_min)}
              </div>
            </div>

            {/* Proportional Event Lanes */}
            <div className="lanes">
              {displayTimeline.map((slot) => {
                const left = pct(slot.start_min);
                const width = Math.max(6, (slot.duration_min / AXIS_SPAN) * 100);
                const isDragging = dragState?.slotId === slot.id;
                const isAffected = affectedSlotId === slot.id && !dragState;
                const isActiveNow =
                  simTimeMin >= slot.start_min && simTimeMin < slot.start_min + slot.duration_min;

                const keynoteClash =
                  slot.kind === "keynote" && slot.start_min < plan.speaker_arrival_min
                    ? `-${plan.speaker_arrival_min - slot.start_min}m before arrival`
                    : null;
                const closeClash =
                  slot.start_min + slot.duration_min > activeVenue.closes_at_min
                    ? `Past ${activeVenue.closes_label}`
                    : null;
                const overlapClash = overlapMap.get(slot.id) || null;
                const clashText = keynoteClash || closeClash || overlapClash;

                // Ghost slot if ghostPlan moved or resized this item
                const ghostSlot = ghostPlan?.timeline.find((g) => g.id === slot.id);
                const showGhost =
                  ghostSlot &&
                  (ghostSlot.start_min !== slot.start_min ||
                    ghostSlot.duration_min !== slot.duration_min);

                const alignFeedbackRight = left > 52;

                return (
                  <div key={slot.id} className="lane-row">
                    {/* Ghost Position */}
                    {showGhost && ghostSlot && (
                      <div
                        className="event-block ghost"
                        style={{
                          left: `${pct(ghostSlot.start_min)}%`,
                          width: `${Math.max(6, (ghostSlot.duration_min / AXIS_SPAN) * 100)}%`,
                        }}
                      >
                        <span className="event-title" style={{ color: "var(--excellent)" }}>
                          {ghostSlot.title} (proposed)
                        </span>
                        <span className="event-time" style={{ color: "var(--excellent)" }}>
                          {fmtShortRange(ghostSlot.start_min, ghostSlot.duration_min)}
                        </span>
                      </div>
                    )}

                    {/* Live Draggable & Resizable Event Block */}
                    <div
                      className={`event-block ${isDragging ? "dragging" : ""} ${
                        clashText ? "clash" : isAffected ? "changed" : ""
                      } ${isActiveNow ? "active-now" : ""}`}
                      style={{ left: `${left}%`, width: `${width}%` }}
                      onPointerDown={(e) => startPointer(e, slot, "move")}
                      title={`${slot.title} (${fmtTime(slot.start_min)} – ${fmtTime(
                        slot.start_min + slot.duration_min
                      )}) — Drag to move, drag right edge to resize`}
                    >
                      {clashText && <span className="event-clash-pill">{clashText}</span>}
                      <span className="event-title">{slot.title}</span>
                      <span className="event-time">
                        {fmtShortRange(slot.start_min, slot.duration_min)}
                      </span>

                      {/* Right-edge Resize Handle */}
                      <div
                        className="resize-handle"
                        title="Drag to resize duration"
                        onPointerDown={(e) => startPointer(e, slot, "resize")}
                      />

                      {/* Inline Attached Chess-Style Feedback (Opens UPWARD so it never clips!) */}
                      {isAffected && lastEval && (
                        <div
                          className="inline-feedback"
                          style={
                            alignFeedbackRight
                              ? { right: 0, left: "auto" }
                              : { left: 0, right: "auto" }
                          }
                          onPointerDown={(e) => e.stopPropagation()}
                        >
                          {expandedWhy && (
                            <div className="feedback-details upward">
                              <div>
                                <strong>Consequence:</strong> {lastEval.consequence}
                              </div>
                              {lastEval.better_alternative && (
                                <div>
                                  <strong>Better move:</strong> {lastEval.better_alternative}
                                </div>
                              )}
                              <div>
                                <strong>Tradeoff:</strong> {lastEval.tradeoff}
                              </div>
                              <div>
                                <strong>Uncertainty:</strong> {lastEval.uncertainty}
                              </div>
                            </div>
                          )}

                          <div className="feedback-head">
                            <div style={{ display: "flex", alignItems: "center", gap: 7, minWidth: 0 }}>
                              <span className={`grade-chip grade-${lastEval.grade}`}>
                                {lastEval.symbol} {lastEval.grade}
                              </span>
                              <span style={{ fontWeight: 500, color: "var(--ink)" }}>
                                {lastEval.explanation}
                              </span>
                            </div>
                            <div style={{ display: "flex", alignItems: "center", gap: 4, flexShrink: 0 }}>
                              <button
                                className="btn"
                                style={{ padding: "2px 7px", fontSize: 11 }}
                                onClick={() => setExpandedWhy((v) => !v)}
                              >
                                Why {expandedWhy ? <ChevronDown size={12} /> : <ChevronUp size={12} />}
                              </button>
                              <button
                                className="btn"
                                style={{ padding: "2px 5px" }}
                                onClick={onDismissFeedback}
                                aria-label="Dismiss feedback"
                              >
                                <X size={12} />
                              </button>
                            </div>
                          </div>
                        </div>
                      )}
                    </div>
                  </div>
                );
              })}
            </div>
          </div>
        </div>
      </div>
    </section>
  );
}
