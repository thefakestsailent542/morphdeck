import { AlertTriangle, CheckCircle2 } from "lucide-react";
import type { ConflictItem } from "../../types";

interface Props {
  conflicts: ConflictItem[];
  onResolve: (conflictId: string, resolution: string) => Promise<void>;
}

export function ConflictResolver({ conflicts, onResolve }: Props) {
  if (!conflicts.length) return null;
  const openCount = conflicts.filter((c) => c.status === "open").length;

  return (
    <section id="sector-fog" className="panel col-7">
      <div className="panel-header">
        <div className="panel-title">
          <AlertTriangle size={16} color="#f43f5e" />
          Fog of War &mdash; Conflicting Intel
        </div>
        <span className={`pill ${openCount > 0 ? "high" : "resolved"}`}>
          {openCount > 0 ? `${openCount} Active Clash${openCount > 1 ? "es" : ""}` : "Fog Cleared"}
        </span>
      </div>

      {conflicts.map((cf) => (
        <div key={cf.id} className="subcard">
          <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 8 }}>
            <strong style={{ fontSize: 14 }}>{cf.title}</strong>
            <span className={`pill ${cf.status === "resolved" ? "resolved" : cf.severity}`}>
              {cf.status === "resolved" ? "Resolved" : cf.severity}
            </span>
          </div>

          <div style={{ fontSize: 12, color: "#94a3b8", margin: "6px 0" }}>
            <strong>A:</strong> {cf.source_a} &nbsp;|&nbsp; <strong>B:</strong> {cf.source_b}
          </div>
          <p style={{ margin: "4px 0 10px", fontSize: 13, color: "#cbd5e1" }}>{cf.description}</p>

          {cf.status === "resolved" ? (
            <div style={{ display: "flex", alignItems: "center", gap: 6, color: "#6ee7b7", fontSize: 13 }}>
              <CheckCircle2 size={15} />
              <span>Locked resolution: {cf.chosen_resolution}</span>
            </div>
          ) : (
            <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
              {cf.resolution_options.map((opt) => (
                <button
                  key={opt}
                  className="btn"
                  style={{ fontSize: 12, padding: "6px 11px" }}
                  onClick={() => onResolve(cf.id, opt)}
                >
                  Choose: {opt}
                </button>
              ))}
            </div>
          )}
        </div>
      ))}
    </section>
  );
}
