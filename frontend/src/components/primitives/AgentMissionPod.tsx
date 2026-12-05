import { useState } from "react";
import { Bot, ExternalLink, Pause, RefreshCw, Send } from "lucide-react";
import type { AgentMissionPod as AgentPodType } from "../../types";

interface Props {
  agents: AgentPodType[];
  onRedirect: (
    agentId: string,
    directive: string,
    action: "redirect" | "pause" | "rerun"
  ) => Promise<void>;
}

export function AgentMissionPod({ agents, onRedirect }: Props) {
  const [inputs, setInputs] = useState<Record<string, string>>({});

  if (!agents.length) return null;

  return (
    <section id="sector-units" className="panel col-12">
      <div className="panel-header">
        <div className="panel-title">
          <Bot size={16} color="#a78bfa" />
          Deployed AI Field Units
        </div>
        <span className="pill">Concurrent Autonomous Ops</span>
      </div>

      <div className="agents-row">
        {agents.map((agent) => (
          <div key={agent.id} className="subcard" style={{ display: "flex", flexDirection: "column", gap: 8 }}>
            <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 8 }}>
              <div>
                <strong style={{ fontSize: 14 }}>{agent.name}</strong>
                <div style={{ fontSize: 11, color: "#94a3b8", textTransform: "uppercase" }}>
                  {agent.agent_type}
                </div>
              </div>
              <span className={`pill ${agent.status}`}>{agent.status}</span>
            </div>

            <div style={{ fontSize: 12, color: "#22d3ee" }}>{agent.current_task || agent.directive}</div>

            {agent.findings.length > 0 && (
              <ul style={{ margin: "2px 0", paddingLeft: 16, fontSize: 12, color: "#cbd5e1", lineHeight: 1.5 }}>
                {agent.findings.slice(0, 3).map((f, i) => (
                  <li key={i}>{f}</li>
                ))}
              </ul>
            )}

            {agent.sources.length > 0 && (
              <div style={{ display: "flex", flexWrap: "wrap", gap: 6 }}>
                {agent.sources.slice(0, 3).map((s, i) => (
                  <a
                    key={i}
                    href={s.url}
                    target="_blank"
                    rel="noreferrer"
                    style={{
                      fontSize: 11,
                      display: "inline-flex",
                      alignItems: "center",
                      gap: 4,
                      background: "#0b1220",
                      border: "1px solid #233047",
                      padding: "3px 7px",
                      borderRadius: 6,
                    }}
                  >
                    <ExternalLink size={11} />
                    {s.title.slice(0, 26)}
                  </a>
                ))}
              </div>
            )}

            <div style={{ display: "flex", gap: 6, marginTop: "auto", paddingTop: 6 }}>
              <input
                className="input"
                style={{ padding: "6px 9px", fontSize: 12 }}
                placeholder={`Redirect ${agent.name}...`}
                value={inputs[agent.id] || ""}
                onChange={(e) => setInputs((p) => ({ ...p, [agent.id]: e.target.value }))}
                onKeyDown={(e) => {
                  if (e.key === "Enter" && inputs[agent.id]?.trim()) {
                    onRedirect(agent.id, inputs[agent.id].trim(), "redirect");
                    setInputs((p) => ({ ...p, [agent.id]: "" }));
                  }
                }}
              />
              <button
                className="btn"
                title="Redirect agent"
                style={{ padding: "6px 9px" }}
                onClick={() => {
                  if (inputs[agent.id]?.trim()) {
                    onRedirect(agent.id, inputs[agent.id].trim(), "redirect");
                    setInputs((p) => ({ ...p, [agent.id]: "" }));
                  }
                }}
              >
                <Send size={13} />
              </button>
              <button
                className="btn"
                title="Re-run"
                style={{ padding: "6px 9px" }}
                onClick={() => onRedirect(agent.id, agent.directive, "rerun")}
              >
                <RefreshCw size={13} />
              </button>
              <button
                className="btn btn-amber"
                title="Pause"
                style={{ padding: "6px 9px" }}
                onClick={() => onRedirect(agent.id, agent.directive, "pause")}
              >
                <Pause size={13} />
              </button>
            </div>
          </div>
        ))}
      </div>
    </section>
  );
}
