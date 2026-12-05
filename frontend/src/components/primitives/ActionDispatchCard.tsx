import { useEffect, useState } from "react";
import { Calendar, ExternalLink, Rocket } from "lucide-react";
import type { ActionDispatchItem } from "../../types";

interface Props {
  actions: ActionDispatchItem[];
  onDispatch: (payload: {
    action_id: string;
    subject: string;
    body: string;
    recipient: string;
    webhook_url?: string;
  }) => Promise<void>;
}

export function ActionDispatchCard({ actions, onDispatch }: Props) {
  const [drafts, setDrafts] = useState<
    Record<string, { subject: string; body: string; recipient: string; webhook_url: string }>
  >({});
  const [busyId, setBusyId] = useState<string | null>(null);

  useEffect(() => {
    setDrafts((prev) => {
      const next = { ...prev };
      for (const a of actions) {
        next[a.id] = {
          subject: a.subject,
          body: a.body,
          recipient: a.recipient,
          webhook_url: prev[a.id]?.webhook_url || "",
        };
      }
      return next;
    });
  }, [actions]);

  if (!actions.length) return null;

  return (
    <section id="sector-orders" className="panel col-12">
      <div className="panel-header">
        <div className="panel-title">
          <Rocket size={16} color="#10b981" />
          Execute Real-World Orders
        </div>
        <span className="pill done">Commander Approval Gate</span>
      </div>

      <div className="options-row">
      {actions.map((act) => {
        const d = drafts[act.id] || {
          subject: act.subject,
          body: act.body,
          recipient: act.recipient,
          webhook_url: "",
        };
        return (
          <div
            key={act.id}
            className={`subcard ${act.status === "dispatched" ? "dispatched-glow" : ""}`}
            style={{ display: "flex", flexDirection: "column", gap: 8 }}
          >
            <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center" }}>
              <strong style={{ fontSize: 14 }}>{act.title}</strong>
              <span className={`pill ${act.status}`}>{act.status}</span>
            </div>

            <input
              className="input"
              style={{ padding: "7px 10px", fontSize: 12 }}
              value={d.subject}
              onChange={(e) =>
                setDrafts((p) => ({ ...p, [act.id]: { ...d, subject: e.target.value } }))
              }
              placeholder="Subject"
            />
            <textarea
              className="textarea"
              rows={4}
              style={{ padding: "8px 10px", fontSize: 12 }}
              value={d.body}
              onChange={(e) =>
                setDrafts((p) => ({ ...p, [act.id]: { ...d, body: e.target.value } }))
              }
            />
            <input
              className="input"
              style={{ padding: "6px 10px", fontSize: 11 }}
              value={d.webhook_url}
              onChange={(e) =>
                setDrafts((p) => ({ ...p, [act.id]: { ...d, webhook_url: e.target.value } }))
              }
              placeholder="Optional: paste Discord / Slack webhook URL for live channel ping"
            />

            <div style={{ display: "flex", alignItems: "center", gap: 8, flexWrap: "wrap" }}>
              <button
                className="btn btn-primary"
                disabled={busyId === act.id}
                onClick={async () => {
                  setBusyId(act.id);
                  try {
                    await onDispatch({
                      action_id: act.id,
                      subject: d.subject,
                      body: d.body,
                      recipient: d.recipient,
                      webhook_url: d.webhook_url || undefined,
                    });
                  } finally {
                    setBusyId(null);
                  }
                }}
              >
                <Rocket size={14} />
                {busyId === act.id ? "Dispatching..." : "Approve & Dispatch"}
              </button>

              {act.brief_url && (
                <a className="btn btn-success" href={act.brief_url} target="_blank" rel="noreferrer">
                  <ExternalLink size={13} /> Open Live Brief
                </a>
              )}
              {act.ics_url && (
                <a className="btn" href={act.ics_url}>
                  <Calendar size={13} /> Download .ics
                </a>
              )}
            </div>

            {act.dispatch_result && (
              <div style={{ fontSize: 12, color: "#6ee7b7" }}>{act.dispatch_result}</div>
            )}
          </div>
        );
      })}
      </div>
    </section>
  );
}
