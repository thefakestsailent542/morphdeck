import { useEffect, useState } from "react";
import { Sliders } from "lucide-react";
import type { ConstraintItem } from "../../types";

interface Props {
  constraints: ConstraintItem[];
  onChange: (constraintId: string, value: number | boolean | string) => Promise<void>;
}

export function ConstraintDeck({ constraints, onChange }: Props) {
  const [drafts, setDrafts] = useState<Record<string, number | boolean | string>>({});

  useEffect(() => {
    const next: Record<string, number | boolean | string> = {};
    constraints.forEach((c) => {
      next[c.id] = c.value;
    });
    setDrafts(next);
  }, [constraints]);

  if (!constraints.length) return null;

  return (
    <section id="sector-resources" className="panel col-5">
      <div className="panel-header">
        <div className="panel-title">
          <Sliders size={16} color="#22d3ee" />
          Mission Resources &amp; Limits
        </div>
        <span className="pill">Direct Unit Steering</span>
      </div>

      {constraints.map((c) => {
        const val = drafts[c.id] ?? c.value;
        return (
          <div key={c.id} className="subcard">
            <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: 6 }}>
              <strong style={{ fontSize: 14 }}>{c.label}</strong>
              <span style={{ color: "#22d3ee", fontWeight: 700, fontSize: 14 }}>
                {typeof val === "boolean" ? (val ? "ON" : "OFF") : `${val}${c.unit ? ` ${c.unit}` : ""}`}
              </span>
            </div>

            {c.kind === "slider" && (
              <>
                <input
                  className="slider"
                  type="range"
                  min={c.min_value ?? 0}
                  max={c.max_value ?? 5000}
                  step={c.step ?? 50}
                  value={Number(val) || 0}
                  onChange={(e) => setDrafts((d) => ({ ...d, [c.id]: Number(e.target.value) }))}
                  onMouseUp={(e) => onChange(c.id, Number((e.target as HTMLInputElement).value))}
                  onTouchEnd={(e) => onChange(c.id, Number((e.target as HTMLInputElement).value))}
                />
                <div style={{ display: "flex", justifyContent: "space-between", fontSize: 11, color: "#94a3b8" }}>
                  <span>{c.min_value ?? 0}</span>
                  <span>Release to redirect agents</span>
                  <span>{c.max_value ?? 5000}</span>
                </div>
              </>
            )}

            {c.kind === "toggle" && (
              <button
                className={`btn ${val ? "btn-success" : ""}`}
                onClick={() => {
                  const next = !val;
                  setDrafts((d) => ({ ...d, [c.id]: next }));
                  onChange(c.id, next);
                }}
              >
                {val ? "Enabled — Click to Disable" : "Disabled — Click to Enable"}
              </button>
            )}

            {c.kind === "select" && c.options && (
              <div style={{ display: "flex", gap: 6, flexWrap: "wrap", marginTop: 4 }}>
                {c.options.map((opt) => (
                  <button
                    key={opt}
                    className={`btn ${String(val) === opt ? "btn-primary" : ""}`}
                    style={{ padding: "5px 10px", fontSize: 12 }}
                    onClick={() => {
                      setDrafts((d) => ({ ...d, [c.id]: opt }));
                      onChange(c.id, opt);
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
    </section>
  );
}
