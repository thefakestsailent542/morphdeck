import { Check, Compass, ExternalLink } from "lucide-react";
import type { OptionItem } from "../../types";

interface Props {
  options: OptionItem[];
  onSelect: (optionId: string) => Promise<void>;
}

export function LiveOptionMatrix({ options, onSelect }: Props) {
  if (!options.length) return null;

  return (
    <section id="sector-strategy" className="panel col-12">
      <div className="panel-header">
        <div className="panel-title">
          <Compass size={16} color="#10b981" />
          Branching Strategies
        </div>
        <span className="pill done">Lock Path to Re-Plan</span>
      </div>

      <div className="options-row">
        {options.map((opt) => (
          <div key={opt.id} className={`subcard ${opt.selected ? "selected" : ""}`}>
            <div style={{ display: "flex", justifyContent: "space-between", alignItems: "flex-start", gap: 8 }}>
              <div>
                <strong style={{ fontSize: 15 }}>{opt.title}</strong>
                <div style={{ fontSize: 12, color: "#94a3b8" }}>{opt.subtitle}</div>
              </div>
              {opt.selected && (
                <span className="pill done">
                  <Check size={11} /> Locked
                </span>
              )}
            </div>

            <div className="metrics-grid">
              {Object.entries(opt.metrics || {}).map(([k, v]) => (
                <span key={k} className="metric-chip">
                  <strong>{k}:</strong> {v}
                </span>
              ))}
            </div>

            {opt.conflict_note && (
              <div
                style={{
                  fontSize: 12,
                  color: "#fda4af",
                  background: "rgba(244, 63, 94, 0.12)",
                  border: "1px solid rgba(244, 63, 94, 0.35)",
                  borderRadius: 8,
                  padding: "6px 8px",
                  marginBottom: 8,
                }}
              >
                Clash: {opt.conflict_note}
              </div>
            )}

            {opt.pros.length > 0 && (
              <div style={{ fontSize: 12, color: "#a7f3d0", marginBottom: 4 }}>
                + {opt.pros.slice(0, 2).join(" • ")}
              </div>
            )}
            {opt.risks.length > 0 && (
              <div style={{ fontSize: 12, color: "#fcd34d", marginBottom: 8 }}>
                ! {opt.risks.slice(0, 2).join(" • ")}
              </div>
            )}

            <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 8, marginTop: 8 }}>
              <button
                className={`btn ${opt.selected ? "btn-success" : "btn-primary"}`}
                style={{ padding: "6px 12px", fontSize: 12 }}
                onClick={() => onSelect(opt.id)}
              >
                {opt.selected ? "Locked into Plan" : "Lock & Propagate"}
              </button>
              {opt.source_url && (
                <a
                  href={opt.source_url}
                  target="_blank"
                  rel="noreferrer"
                  style={{ fontSize: 12, display: "inline-flex", alignItems: "center", gap: 4 }}
                >
                  Source <ExternalLink size={12} />
                </a>
              )}
            </div>
          </div>
        ))}
      </div>
    </section>
  );
}
