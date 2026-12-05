import { useRef, useState } from "react";
import { ArrowRight, Crosshair, FileUp, Play, ShieldAlert } from "lucide-react";
import type { SamplePackMeta } from "../types";

interface Props {
  packs: SamplePackMeta[];
  loading: boolean;
  onSubmitText: (rawText: string, intent: string) => Promise<void>;
  onUploadFile: (file: File, intent: string) => Promise<void>;
  onLoadPack: (packId: string) => Promise<void>;
}

export function ChaosDropZone({ packs, loading, onSubmitText, onUploadFile, onLoadPack }: Props) {
  const [rawText, setRawText] = useState("");
  const [intent, setIntent] = useState("");
  const fileRef = useRef<HTMLInputElement | null>(null);

  return (
    <div className="drop-hero">
      <div style={{ display: "flex", alignItems: "center", gap: 8, marginBottom: 14 }}>
        <span className="pill running">
          <Crosshair size={12} /> Tactical Personal Intelligence
        </span>
      </div>

      <h2>Turn messy real-world chaos into a live tactical mission.</h2>
      <p>
        Instead of reading walls of AI text, MorphDeck transforms conflicting emails, chats, and
        documents into an interactive command deck with 3 autonomous AI units you steer by touch or
        live voice.
      </p>

      <div className="how-strip">
        <div className="how-step">
          <div className="how-step-num">STEP 01</div>
          <strong>Drop Conflicting Intel</strong>
          <span>Feed messy emails, group chats, screenshots, or launch a 1-click live scenario.</span>
        </div>
        <div className="how-step">
          <div className="how-step-num">STEP 02</div>
          <strong>Steer 3 Autonomous Units</strong>
          <span>Clear contradictions, drag budget/limit dials, or speak orders on Ops Radio.</span>
        </div>
        <div className="how-step">
          <div className="how-step-num">STEP 03</div>
          <strong>Execute Real Outcomes</strong>
          <span>Approve &amp; dispatch live web briefs, calendar invites (.ics), and channel pings.</span>
        </div>
      </div>

      {packs.length > 0 && (
        <div style={{ marginBottom: 26 }}>
          <div
            style={{
              fontFamily: "var(--font-mono)",
              fontSize: 11,
              color: "#22d3ee",
              textTransform: "uppercase",
              fontWeight: 700,
              letterSpacing: "0.08em",
            }}
          >
            Launch a Live Mission Scenario (Recommended Start)
          </div>
          <div className="pack-grid">
            {packs.map((p) => (
              <button
                key={p.id}
                className="pack-card"
                disabled={loading}
                onClick={() => onLoadPack(p.id)}
              >
                <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 8 }}>
                  <strong style={{ fontSize: 15.5, display: "flex", alignItems: "center", gap: 8 }}>
                    <ShieldAlert size={17} color="#22d3ee" />
                    {p.name}
                  </strong>
                  <span className="pill">{p.artifact_count} sources</span>
                </div>
                <div style={{ fontSize: 13, color: "#94a3b8", marginTop: 8, lineHeight: 1.5 }}>
                  {p.tagline}
                </div>
                <div
                  style={{
                    marginTop: 14,
                    display: "inline-flex",
                    alignItems: "center",
                    gap: 6,
                    fontSize: 12.5,
                    fontWeight: 700,
                    color: "#22d3ee",
                  }}
                >
                  {loading ? "Deploying Mission..." : "Launch Mission"} <ArrowRight size={14} />
                </div>
              </button>
            ))}
          </div>
        </div>
      )}

      <div style={{ paddingTop: 22, borderTop: "1px solid rgba(148,163,184,0.16)", display: "flex", flexDirection: "column", gap: 12 }}>
        <div
          style={{
            fontFamily: "var(--font-mono)",
            fontSize: 11,
            color: "#94a3b8",
            textTransform: "uppercase",
            fontWeight: 700,
            letterSpacing: "0.06em",
          }}
        >
          Or Drop Your Own Messy Context
        </div>
        <textarea
          className="textarea"
          rows={3}
          placeholder="Paste conflicting emails, group chat messages, contracts, or messy notes..."
          value={rawText}
          onChange={(e) => setRawText(e.target.value)}
        />
        <input
          className="input"
          placeholder="What outcome do you want? (e.g., Rescue our event under S$2,000, or audit this lease)"
          value={intent}
          onChange={(e) => setIntent(e.target.value)}
        />

        <div style={{ display: "flex", gap: 10, flexWrap: "wrap", alignItems: "center" }}>
          <button
            className="btn btn-primary"
            disabled={loading || !rawText.trim()}
            onClick={() => onSubmitText(rawText, intent)}
          >
            <Play size={15} />
            {loading ? "Deploying Mission..." : "Deploy Custom Mission"}
          </button>

          <input
            ref={fileRef}
            type="file"
            accept="image/*,.pdf,.txt,.md,.csv,.eml"
            style={{ display: "none" }}
            onChange={(e) => {
              const f = e.target.files?.[0];
              if (f) onUploadFile(f, intent);
            }}
          />
          <button className="btn" disabled={loading} onClick={() => fileRef.current?.click()}>
            <FileUp size={15} /> Upload Screenshot / PDF / Doc
          </button>
        </div>
      </div>
    </div>
  );
}
