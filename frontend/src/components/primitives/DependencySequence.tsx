import { GitBranch } from "lucide-react";
import type { DependencyStep } from "../../types";

interface Props {
  steps: DependencyStep[];
}

export function DependencySequence({ steps }: Props) {
  if (!steps.length) return null;

  return (
    <section className="panel col-12">
      <div className="panel-header">
        <div className="panel-title">
          <GitBranch size={16} color="#3b82f6" />
          Operation Timeline
        </div>
        <span className="pill">Auto-Recomputed</span>
      </div>

      <div style={{ display: "flex", flexDirection: "column", gap: 10 }}>
        {steps.map((s) => (
          <div key={s.id} className="subcard" style={{ display: "flex", justifyContent: "space-between", gap: 12 }}>
            <div>
              <div style={{ fontSize: 12, color: "#22d3ee", fontWeight: 700 }}>{s.time_or_order}</div>
              <strong style={{ fontSize: 14 }}>{s.title}</strong>
              {s.note && <div style={{ fontSize: 12, color: "#94a3b8", marginTop: 3 }}>{s.note}</div>}
            </div>
            <div style={{ textAlign: "right", flexShrink: 0 }}>
              <span className={`pill ${s.status}`}>{s.status}</span>
              {s.owner && <div style={{ fontSize: 11, color: "#94a3b8", marginTop: 4 }}>{s.owner}</div>}
            </div>
          </div>
        ))}
      </div>
    </section>
  );
}
