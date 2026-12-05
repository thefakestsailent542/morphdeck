import { Map } from "lucide-react";
import type { SituationState } from "../types";

export type MissionStage = "fog" | "units" | "strategy" | "orders" | "all";

interface Props {
  state: SituationState;
  activeStage: MissionStage;
  onSelectStage: (stage: MissionStage) => void;
}

/**
 * Interactive 4-Stage Tactical Mission Map.
 * Clicking any sector switches the focused stage below.
 */
export function TacticalMissionMap({ state, activeStage, onSelectStage }: Props) {
  const openConflicts = state.conflicts.filter((c) => c.status !== "resolved").length;
  const totalConflicts = state.conflicts.length;
  const units = state.agents.slice(0, 3);
  const runningUnits = units.filter((u) => u.status === "running").length;
  const selectedOpt = state.options.find((o) => o.selected);
  const dispatchedCount = state.actions.filter((a) => a.status === "dispatched").length;

  const isSelected = (s: MissionStage) => activeStage === s;

  return (
    <section className="tactical-map-card">
      <div className="panel-header" style={{ marginBottom: 8 }}>
        <div className="panel-title">
          <Map size={15} color="#22d3ee" />
          Mission Flow Map
        </div>
        <span style={{ fontSize: 12, color: "#94a3b8" }}>
          Click any stage to focus on it
        </span>
      </div>

      <svg
        viewBox="0 0 980 116"
        style={{ width: "100%", height: "auto", display: "block", overflow: "visible" }}
        role="img"
        aria-label="Interactive 4-Stage Mission Map"
      >
        {/* Connecting Flow Arrows */}
        <line
          x1="226" y1="58" x2="262" y2="58"
          stroke={openConflicts === 0 ? "#10b981" : "#334155"}
          strokeWidth="2.5"
          className={runningUnits > 0 ? "flow-edge-active" : undefined}
        />
        <line
          x1="478" y1="58" x2="514" y2="58"
          stroke={runningUnits > 0 ? "#22d3ee" : state.options.length > 0 ? "#10b981" : "#334155"}
          strokeWidth="2.5"
          className={runningUnits > 0 ? "flow-edge-active" : undefined}
        />
        <line
          x1="730" y1="58" x2="766" y2="58"
          stroke={dispatchedCount > 0 ? "#10b981" : selectedOpt ? "#22d3ee" : "#334155"}
          strokeWidth="2.5"
          className={runningUnits > 0 ? "flow-edge-active" : undefined}
        />

        {/* Stage 1: Clear Fog & Limits */}
        <g style={{ cursor: "pointer" }} onClick={() => onSelectStage("fog")}>
          <rect
            x="10" y="10" width="216" height="96" rx="14"
            fill={isSelected("fog") ? "rgba(244, 63, 94, 0.14)" : "#0b1222"}
            stroke={isSelected("fog") ? "#f43f5e" : openConflicts > 0 ? "rgba(244,63,94,0.55)" : "#10b981"}
            strokeWidth={isSelected("fog") ? 2.5 : 1.5}
          />
          <text x="26" y="34" fill="#94a3b8" fontSize="10" fontWeight="700" letterSpacing="1">
            01 &bull; CLASHES &amp; LIMITS
          </text>
          <text x="26" y="60" fill="#f8fafc" fontSize="14.5" fontWeight="700">
            {openConflicts > 0 ? `${openConflicts} Open Clash${openConflicts > 1 ? "es" : ""}` : "Fog Cleared"}
          </text>
          <text x="26" y="84" fill="#94a3b8" fontSize="11.5">
            {totalConflicts - openConflicts}/{totalConflicts} ruled &bull; {state.constraints.length} limits
          </text>
        </g>

        {/* Stage 2: Field Units */}
        <g style={{ cursor: "pointer" }} onClick={() => onSelectStage("units")}>
          <rect
            x="262" y="10" width="216" height="96" rx="14"
            fill={isSelected("units") ? "rgba(167, 139, 250, 0.14)" : "#0b1222"}
            stroke={isSelected("units") ? "#a78bfa" : runningUnits > 0 ? "#22d3ee" : "#334155"}
            strokeWidth={isSelected("units") ? 2.5 : 1.5}
          />
          <text x="278" y="34" fill="#94a3b8" fontSize="10" fontWeight="700" letterSpacing="1">
            02 &bull; AI FIELD UNITS
          </text>
          <text x="278" y="60" fill="#f8fafc" fontSize="14.5" fontWeight="700">
            {runningUnits > 0 ? `${runningUnits} Working Live...` : `${units.length} Units Ready`}
          </text>
          <text x="278" y="84" fill={runningUnits > 0 ? "#22d3ee" : "#94a3b8"} fontSize="11.5">
            Scout, Planner &amp; Executor
          </text>
        </g>

        {/* Stage 3: Choose Strategy */}
        <g style={{ cursor: "pointer" }} onClick={() => onSelectStage("strategy")}>
          <rect
            x="514" y="10" width="216" height="96" rx="14"
            fill={isSelected("strategy") ? "rgba(34, 211, 238, 0.14)" : "#0b1222"}
            stroke={isSelected("strategy") ? "#22d3ee" : selectedOpt ? "rgba(34,211,238,0.55)" : "#334155"}
            strokeWidth={isSelected("strategy") ? 2.5 : 1.5}
          />
          <text x="530" y="34" fill="#94a3b8" fontSize="10" fontWeight="700" letterSpacing="1">
            03 &bull; STRATEGY &amp; PLAN
          </text>
          <text x="530" y="60" fill="#f8fafc" fontSize="14" fontWeight="700">
            {selectedOpt
              ? selectedOpt.title.length > 22
                ? `${selectedOpt.title.slice(0, 21)}…`
                : selectedOpt.title
              : "Scouting Options..."}
          </text>
          <text x="530" y="84" fill="#22d3ee" fontSize="11.5">
            {state.options.length} options &bull; {state.sequence.length} steps
          </text>
        </g>

        {/* Stage 4: Execute Orders */}
        <g style={{ cursor: "pointer" }} onClick={() => onSelectStage("orders")}>
          <rect
            x="766" y="10" width="204" height="96" rx="14"
            fill={isSelected("orders") || dispatchedCount > 0 ? "rgba(16, 185, 129, 0.14)" : "#0b1222"}
            stroke={isSelected("orders") || dispatchedCount > 0 ? "#10b981" : "#334155"}
            strokeWidth={isSelected("orders") ? 2.5 : 1.5}
          />
          <text x="782" y="34" fill="#94a3b8" fontSize="10" fontWeight="700" letterSpacing="1">
            04 &bull; EXECUTE ORDERS
          </text>
          <text x="782" y="60" fill={dispatchedCount > 0 ? "#6ee7b7" : "#f8fafc"} fontSize="14.5" fontWeight="700">
            {dispatchedCount > 0 ? `${dispatchedCount} Dispatched` : `${state.actions.length} Ready to Send`}
          </text>
          <text x="782" y="84" fill="#94a3b8" fontSize="11.5">
            Live brief, .ics &amp; webhook
          </text>
        </g>
      </svg>
    </section>
  );
}
