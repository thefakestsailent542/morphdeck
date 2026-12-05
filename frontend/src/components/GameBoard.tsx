import { useEffect, useState } from "react";
import {
  AlertTriangle,
  Calendar,
  Check,
  Compass,
  ExternalLink,
  Pause,
  RefreshCw,
  Rocket,
  Send,
  Sliders,
  Sparkles,
  Trophy,
  X,
} from "lucide-react";
import type {
  ActionDispatchItem,
  AgentMissionPod,
  ConflictItem,
  ConstraintItem,
  OptionItem,
  SituationState,
} from "../types";

interface Props {
  state: SituationState;
  onResolveConflict: (id: string, resolution: string) => Promise<void>;
  onUpdateConstraint: (id: string, value: number | boolean | string) => Promise<void>;
  onRedirectAgent: (id: string, directive: string, action: "redirect" | "pause" | "rerun") => Promise<void>;
  onSelectOption: (id: string) => Promise<void>;
  onDispatch: (payload: {
    action_id: string;
    subject: string;
    body: string;
    recipient: string;
    webhook_url?: string;
  }) => Promise<void>;
}

type ModalState =
  | { kind: "conflict"; item: ConflictItem }
  | { kind: "unit"; item: AgentMissionPod }
  | { kind: "launch"; item: ActionDispatchItem }
  | null;

const UNIT_META: Record<string, { emoji: string; color: string; tag: string }> = {
  scout: { emoji: "🔭", color: "#22d3ee", tag: "SCOUT" },
  planner: { emoji: "🧭", color: "#a78bfa", tag: "PLANNER" },
  executor: { emoji: "🚀", color: "#10b981", tag: "DISPATCH" },
};

export function GameBoard({
  state,
  onResolveConflict,
  onUpdateConstraint,
  onRedirectAgent,
  onSelectOption,
  onDispatch,
}: Props) {
  const [modal, setModal] = useState<ModalState>(null);
  const [unitOrder, setUnitOrder] = useState("");
  const [sliderDrafts, setSliderDrafts] = useState<Record<string, number | boolean | string>>({});

  // Launch modal editable fields
  const primaryAction = state.actions[0];
  const [launchSubject, setLaunchSubject] = useState("");
  const [launchBody, setLaunchBody] = useState("");
  const [launchWebhook, setLaunchWebhook] = useState("");
  const [dispatching, setDispatching] = useState(false);

  useEffect(() => {
    const next: Record<string, number | boolean | string> = {};
    state.constraints.forEach((c) => {
      next[c.id] = c.value;
    });
    setSliderDrafts(next);
  }, [state.constraints]);

  useEffect(() => {
    if (primaryAction) {
      setLaunchSubject(primaryAction.subject);
      setLaunchBody(primaryAction.body);
    }
  }, [primaryAction?.id, primaryAction?.subject, primaryAction?.body]);

  // Keep open modal synced with live SSE state
  const liveConflict =
    modal?.kind === "conflict"
      ? state.conflicts.find((c) => c.id === modal.item.id) ?? modal.item
      : null;
  const liveUnit =
    modal?.kind === "unit"
      ? state.agents.find((a) => a.id === modal.item.id) ?? modal.item
      : null;
  const liveAction =
    modal?.kind === "launch"
      ? state.actions.find((a) => a.id === modal.item.id) ?? modal.item
      : null;

  const openConflicts = state.conflicts.filter((c) => c.status !== "resolved").length;
  const anyUnitRunning = state.agents.some((a) => a.status === "running");
  const isVictory = state.actions.some((a) => a.status === "dispatched");
  const dispatchedAction = state.actions.find((a) => a.status === "dispatched");

  return (
    <div className="game-layout">
      {/* MAIN PLAYABLE BOARD */}
      <div className="game-board">
        {/* Background animated energy connectors */}
        <svg className="board-wires" viewBox="0 0 1000 420" preserveAspectRatio="none" aria-hidden="true">
          <path
            d="M 275 110 C 335 110, 335 115, 395 115"
            fill="none"
            stroke={openConflicts > 0 ? "rgba(244,63,94,0.45)" : "rgba(16,185,129,0.5)"}
            strokeWidth="2.5"
            className={anyUnitRunning ? "flow-edge-active" : undefined}
          />
          <path
            d="M 275 210 C 335 210, 335 210, 395 210"
            fill="none"
            stroke={openConflicts > 0 ? "rgba(244,63,94,0.45)" : "rgba(16,185,129,0.5)"}
            strokeWidth="2.5"
            className={anyUnitRunning ? "flow-edge-active" : undefined}
          />
          <path
            d="M 275 310 C 335 310, 335 305, 395 305"
            fill="none"
            stroke={openConflicts > 0 ? "rgba(244,63,94,0.45)" : "rgba(16,185,129,0.5)"}
            strokeWidth="2.5"
            className={anyUnitRunning ? "flow-edge-active" : undefined}
          />
          <path
            d="M 605 115 C 660 115, 660 140, 710 140"
            fill="none"
            stroke={anyUnitRunning ? "#22d3ee" : "rgba(34,211,238,0.4)"}
            strokeWidth="2.5"
            className={anyUnitRunning ? "flow-edge-active" : undefined}
          />
          <path
            d="M 605 210 C 660 210, 660 210, 710 210"
            fill="none"
            stroke={anyUnitRunning ? "#a78bfa" : "rgba(167,139,250,0.35)"}
            strokeWidth="2.5"
            className={anyUnitRunning ? "flow-edge-active" : undefined}
          />
          <path
            d="M 605 305 C 660 305, 660 325, 710 325"
            fill="none"
            stroke={isVictory ? "#10b981" : "rgba(16,185,129,0.4)"}
            strokeWidth="2.5"
            className={anyUnitRunning ? "flow-edge-active" : undefined}
          />
        </svg>

        {/* COLUMN 1: FOG OF WAR (Tap red tokens to clear!) */}
        <div className="board-col">
          <div className="zone-label">
            <span className="zone-step">1</span>
            FOG OF WAR
            <span className={`pill ${openConflicts > 0 ? "high" : "done"}`}>
              {openConflicts > 0 ? `${openConflicts} Left` : "Clear"}
            </span>
          </div>

          <div className="token-stack">
            {state.conflicts.map((cf) => {
              const resolved = cf.status === "resolved";
              return (
                <button
                  key={cf.id}
                  className={`game-token ${resolved ? "token-clear" : "token-clash"}`}
                  onClick={() => setModal({ kind: "conflict", item: cf })}
                >
                  <div className="token-top">
                    <span className="token-icon">{resolved ? "✅" : "⚠️"}</span>
                    <span className="token-title">{cf.title}</span>
                  </div>
                  <div className="token-sub">
                    {resolved ? `Ruled: ${cf.chosen_resolution}` : "Tap to resolve clash →"}
                  </div>
                </button>
              );
            })}
          </div>
        </div>

        {/* COLUMN 2: YOUR 3 AI UNITS (Tap any unit to inspect or redirect!) */}
        <div className="board-col">
          <div className="zone-label">
            <span className="zone-step">2</span>
            YOUR AI SQUAD
            <span className={`pill ${anyUnitRunning ? "running" : "done"}`}>
              {anyUnitRunning ? "Working" : "Ready"}
            </span>
          </div>

          <div className="token-stack">
            {state.agents.map((agent) => {
              const meta = UNIT_META[agent.agent_type] || UNIT_META.scout;
              const running = agent.status === "running";
              return (
                <button
                  key={agent.id}
                  className={`game-token unit-token ${running ? "unit-running" : ""}`}
                  style={{ borderColor: running ? meta.color : undefined }}
                  onClick={() => {
                    setUnitOrder("");
                    setModal({ kind: "unit", item: agent });
                  }}
                >
                  <div className="token-top">
                    <span className="unit-avatar" style={{ borderColor: meta.color }}>
                      {meta.emoji}
                    </span>
                    <div style={{ textAlign: "left", flex: 1, minWidth: 0 }}>
                      <div className="token-title">{agent.name}</div>
                      <div className="token-sub" style={{ color: running ? meta.color : undefined }}>
                        {agent.current_task || agent.role}
                      </div>
                    </div>
                    <span className={`pill ${agent.status}`}>{agent.status}</span>
                  </div>
                </button>
              );
            })}
          </div>
        </div>

        {/* COLUMN 3: STRATEGY TILES + BIG LAUNCH BUTTON */}
        <div className="board-col">
          <div className="zone-label">
            <span className="zone-step">3</span>
            PICK STRATEGY &amp; LAUNCH
          </div>

          <div className="token-stack">
            {state.options.length === 0 ? (
              <div className="game-token" style={{ cursor: "default", opacity: 0.75 }}>
                <div className="token-title">🔭 Scout is searching options...</div>
                <div className="token-sub">Real choices will appear here in a few seconds.</div>
              </div>
            ) : (
              state.options.slice(0, 3).map((opt) => (
                <button
                  key={opt.id}
                  className={`game-token strategy-token ${opt.selected ? "token-locked" : ""}`}
                  onClick={() => onSelectOption(opt.id)}
                >
                  <div className="token-top">
                    <span className="token-icon">{opt.selected ? "⭐" : "🎯"}</span>
                    <span className="token-title">{opt.title}</span>
                    {opt.selected && <span className="pill done">Locked</span>}
                  </div>
                  <div className="token-sub">
                    {Object.entries(opt.metrics || {})
                      .slice(0, 2)
                      .map(([k, v]) => `${k}: ${v}`)
                      .join(" • ") || opt.subtitle}
                  </div>
                </button>
              ))
            )}

            {primaryAction && (
              <button
                className={`launch-btn ${isVictory ? "launch-victory" : ""}`}
                onClick={() => setModal({ kind: "launch", item: primaryAction })}
              >
                {isVictory ? <Trophy size={18} /> : <Rocket size={18} />}
                <span>{isVictory ? "MISSION EXECUTED — VIEW BRIEF" : "EXECUTE MISSION"}</span>
              </button>
            )}
          </div>
        </div>
      </div>

      {/* SLIM RIGHT RAIL: LIVE RESOURCE DIALS */}
      <aside className="resource-rail">
        <div className="zone-label" style={{ marginBottom: 6 }}>
          <Sliders size={14} color="#22d3ee" />
          LIVE LIMITS
        </div>
        <div style={{ fontSize: 12, color: "#94a3b8", marginBottom: 12 }}>
          Drag any dial (or say it on Ops Radio) to steer your squad.
        </div>

        <div style={{ display: "flex", flexDirection: "column", gap: 12 }}>
          {state.constraints.map((c: ConstraintItem) => {
            const val = sliderDrafts[c.id] ?? c.value;
            return (
              <div key={c.id} className="rail-card">
                <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 6, marginBottom: 6 }}>
                  <span style={{ fontSize: 12.5, fontWeight: 600 }}>{c.label}</span>
                  <span className="rail-val">
                    {typeof val === "boolean" ? (val ? "ON" : "OFF") : `${val}${c.unit ? ` ${c.unit}` : ""}`}
                  </span>
                </div>

                {c.kind === "slider" && (
                  <input
                    className="slider"
                    type="range"
                    min={c.min_value ?? 0}
                    max={c.max_value ?? 5000}
                    step={c.step ?? 50}
                    value={Number(val) || 0}
                    onChange={(e) =>
                      setSliderDrafts((d) => ({ ...d, [c.id]: Number(e.target.value) }))
                    }
                    onMouseUp={(e) =>
                      onUpdateConstraint(c.id, Number((e.target as HTMLInputElement).value))
                    }
                    onTouchEnd={(e) =>
                      onUpdateConstraint(c.id, Number((e.target as HTMLInputElement).value))
                    }
                  />
                )}

                {c.kind === "toggle" && (
                  <button
                    className={`btn ${val ? "btn-success" : ""}`}
                    style={{ width: "100%", justifyContent: "center", padding: "6px 10px", fontSize: 12 }}
                    onClick={() => {
                      const next = !val;
                      setSliderDrafts((d) => ({ ...d, [c.id]: next }));
                      onUpdateConstraint(c.id, next);
                    }}
                  >
                    {val ? "ON (Tap to disable)" : "OFF (Tap to enable)"}
                  </button>
                )}

                {c.kind === "select" && c.options && (
                  <div style={{ display: "flex", gap: 5, flexWrap: "wrap" }}>
                    {c.options.map((opt) => (
                      <button
                        key={opt}
                        className={`btn ${String(val) === opt ? "btn-primary" : ""}`}
                        style={{ padding: "4px 8px", fontSize: 11.5 }}
                        onClick={() => {
                          setSliderDrafts((d) => ({ ...d, [c.id]: opt }));
                          onUpdateConstraint(c.id, opt);
                        }}
                      >
                        {opt}
                      </button>
                    ))}
                  </div>
                )}
              </div>
            );
          })}
        </div>

        {/* Victory quick links */}
        {dispatchedAction && (
          <div className="rail-card" style={{ marginTop: 14, borderColor: "#10b981" }}>
            <div style={{ fontSize: 12, fontWeight: 700, color: "#6ee7b7", marginBottom: 8 }}>
              🎉 Live Mission Outputs
            </div>
            <div style={{ display: "flex", flexDirection: "column", gap: 6 }}>
              {dispatchedAction.brief_url && (
                <a className="btn btn-success" href={dispatchedAction.brief_url} target="_blank" rel="noreferrer">
                  <ExternalLink size={13} /> Open Live Brief
                </a>
              )}
              {dispatchedAction.ics_url && (
                <a className="btn" href={dispatchedAction.ics_url}>
                  <Calendar size={13} /> Download .ics Invite
                </a>
              )}
            </div>
          </div>
        )}
      </aside>

      {/* INTERACTIVE GAME POPOVER MODAL */}
      {modal && (
        <div className="modal-backdrop" onClick={() => setModal(null)}>
          <div className="modal-card" onClick={(e) => e.stopPropagation()}>
            <button className="modal-close" onClick={() => setModal(null)} aria-label="Close">
              <X size={18} />
            </button>

            {/* 1. CLASH RULING MODAL */}
            {liveConflict && (
              <>
                <div className="pill high" style={{ marginBottom: 10 }}>
                  <AlertTriangle size={12} /> Fog of War Clash
                </div>
                <h3 style={{ margin: "0 0 8px", fontSize: 20 }}>{liveConflict.title}</h3>
                <p style={{ margin: "0 0 14px", color: "#cbd5e1", fontSize: 14, lineHeight: 1.5 }}>
                  {liveConflict.description}
                </p>
                <div className="clash-vs">
                  <div>
                    <small>SOURCE A</small>
                    <strong>{liveConflict.source_a}</strong>
                  </div>
                  <div>
                    <small>SOURCE B</small>
                    <strong>{liveConflict.source_b}</strong>
                  </div>
                </div>
                <div style={{ display: "flex", flexDirection: "column", gap: 8, marginTop: 16 }}>
                  {liveConflict.resolution_options.map((opt) => (
                    <button
                      key={opt}
                      className="btn btn-primary"
                      style={{ justifyContent: "space-between", padding: "11px 14px" }}
                      onClick={async () => {
                        await onResolveConflict(liveConflict.id, opt);
                        setModal(null);
                      }}
                    >
                      <span>{opt}</span>
                      <Check size={15} />
                    </button>
                  ))}
                </div>
              </>
            )}

            {/* 2. AI UNIT ORDERS MODAL */}
            {liveUnit && (
              <>
                <div className={`pill ${liveUnit.status}`} style={{ marginBottom: 10 }}>
                  <Sparkles size={12} /> {liveUnit.agent_type.toUpperCase()} UNIT &bull; {liveUnit.status}
                </div>
                <h3 style={{ margin: "0 0 6px", fontSize: 20 }}>{liveUnit.name}</h3>
                <p style={{ margin: "0 0 12px", color: "#94a3b8", fontSize: 13.5 }}>{liveUnit.role}</p>

                {liveUnit.findings.length > 0 && (
                  <div className="rail-card" style={{ marginBottom: 14 }}>
                    <div style={{ fontSize: 11, color: "#22d3ee", fontWeight: 700, marginBottom: 6 }}>
                      LATEST INTEL
                    </div>
                    <ul style={{ margin: 0, paddingLeft: 18, fontSize: 13, lineHeight: 1.55, color: "#e2e8f0" }}>
                      {liveUnit.findings.map((f, i) => (
                        <li key={i}>{f}</li>
                      ))}
                    </ul>
                  </div>
                )}

                <div style={{ display: "flex", gap: 8 }}>
                  <input
                    className="input"
                    placeholder={`Give ${liveUnit.name} a new order...`}
                    value={unitOrder}
                    onChange={(e) => setUnitOrder(e.target.value)}
                    onKeyDown={async (e) => {
                      if (e.key === "Enter" && unitOrder.trim()) {
                        await onRedirectAgent(liveUnit.id, unitOrder.trim(), "redirect");
                        setModal(null);
                      }
                    }}
                  />
                  <button
                    className="btn btn-primary"
                    disabled={!unitOrder.trim()}
                    onClick={async () => {
                      await onRedirectAgent(liveUnit.id, unitOrder.trim(), "redirect");
                      setModal(null);
                    }}
                  >
                    <Send size={14} /> Order
                  </button>
                </div>

                <div style={{ display: "flex", gap: 8, marginTop: 12 }}>
                  <button
                    className="btn"
                    onClick={async () => {
                      await onRedirectAgent(liveUnit.id, liveUnit.directive, "rerun");
                      setModal(null);
                    }}
                  >
                    <RefreshCw size={14} /> Re-Deploy Unit
                  </button>
                  <button
                    className="btn btn-amber"
                    onClick={async () => {
                      await onRedirectAgent(liveUnit.id, liveUnit.directive, "pause");
                      setModal(null);
                    }}
                  >
                    <Pause size={14} /> Hold Position
                  </button>
                </div>
              </>
            )}

            {/* 3. LAUNCH / EXECUTE MISSION MODAL */}
            {liveAction && (
              <>
                <div className="pill done" style={{ marginBottom: 10 }}>
                  <Compass size={12} /> Final Launch Gate
                </div>
                <h3 style={{ margin: "0 0 6px", fontSize: 20 }}>{liveAction.title}</h3>
                <p style={{ margin: "0 0 12px", color: "#94a3b8", fontSize: 13 }}>
                  Approving publishes a real live Cloud Run brief page, generates a downloadable `.ics`
                  calendar invite, and optionally pings your webhook.
                </p>

                <div style={{ display: "flex", flexDirection: "column", gap: 10 }}>
                  <input
                    className="input"
                    value={launchSubject}
                    onChange={(e) => setLaunchSubject(e.target.value)}
                    placeholder="Subject"
                  />
                  <textarea
                    className="textarea"
                    rows={4}
                    value={launchBody}
                    onChange={(e) => setLaunchBody(e.target.value)}
                  />
                  <input
                    className="input"
                    style={{ fontSize: 12 }}
                    value={launchWebhook}
                    onChange={(e) => setLaunchWebhook(e.target.value)}
                    placeholder="Optional: Discord / Slack webhook URL for live channel ping"
                  />
                </div>

                {liveAction.dispatch_result && (
                  <div
                    style={{
                      marginTop: 12,
                      padding: 10,
                      borderRadius: 10,
                      background: "rgba(16,185,129,0.14)",
                      border: "1px solid rgba(16,185,129,0.45)",
                      color: "#6ee7b7",
                      fontSize: 13,
                    }}
                  >
                    🎉 {liveAction.dispatch_result}
                  </div>
                )}

                <div style={{ display: "flex", gap: 10, flexWrap: "wrap", marginTop: 14 }}>
                  <button
                    className="btn btn-primary"
                    disabled={dispatching}
                    onClick={async () => {
                      setDispatching(true);
                      try {
                        await onDispatch({
                          action_id: liveAction.id,
                          subject: launchSubject,
                          body: launchBody,
                          recipient: liveAction.recipient,
                          webhook_url: launchWebhook || undefined,
                        });
                      } finally {
                        setDispatching(false);
                      }
                    }}
                  >
                    <Rocket size={15} />
                    {dispatching ? "Launching..." : "Confirm & Execute Real Order"}
                  </button>

                  {liveAction.brief_url && (
                    <a className="btn btn-success" href={liveAction.brief_url} target="_blank" rel="noreferrer">
                      <ExternalLink size={14} /> Open Live Brief
                    </a>
                  )}
                  {liveAction.ics_url && (
                    <a className="btn" href={liveAction.ics_url}>
                      <Calendar size={14} /> Download .ics
                    </a>
                  )}
                </div>
              </>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
