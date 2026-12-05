import { useState } from "react";
import { ArrowRight, Play, Sparkles, Users, Wallet } from "lucide-react";
import {
  DEFAULT_CARDS,
  INITIAL_SNAPSHOT,
  MISSION_2_SNAPSHOT,
  type PlanSnapshot,
  type TacticalCard,
} from "../strategyData";

interface Props {
  onStartMission: (snapshot: PlanSnapshot, cards: TacticalCard[]) => void;
}

export function MissionSelect({ onStartMission }: Props) {
  const [rawText, setRawText] = useState("");
  const [goal, setGoal] = useState("");
  const [generating, setGenerating] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const handleGenerate = async () => {
    if (!rawText.trim() || generating) return;
    setGenerating(true);
    setError(null);
    try {
      const r = await fetch("/api/strategy/custom-mission", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ raw_text: rawText.trim(), goal: goal.trim() }),
      });
      if (!r.ok) throw new Error(await r.text());
      const data = (await r.json()) as { snapshot: PlanSnapshot; cards: TacticalCard[] };
      onStartMission(data.snapshot, data.cards.length ? data.cards : DEFAULT_CARDS);
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setGenerating(false);
    }
  };

  return (
    <div className="mission-select-page">
      <div className="mission-select-card">
        <div className="ms-kicker">MORPHDECK &bull; 2D CRISIS-OPS STRATEGY GAME</div>
        <h1>Plan, play, and test your real-world event in 12 seconds.</h1>
        <p className="ms-sub">
          Press <strong>Run Night</strong> to watch 60+ animated guests, speaker travel, and venue
          curfews unfold live. Play Gemini-powered Tactical Cards, drag the timeline, or speak on
          <strong> Gemini Live Voice</strong> to turn a crisis into an S-Rank run—then publish the
          real brief &amp; calendar invite.
        </p>

        <div className="ms-grid">
          <button
            className="ms-tile"
            onClick={() => onStartMission(INITIAL_SNAPSHOT, DEFAULT_CARDS)}
          >
            <div className="ms-tile-top">
              <span className="status-pill confirmed">Mission 1</span>
              <Play size={16} />
            </div>
            <h3>The Flooded Hall</h3>
            <p>
              Campus Hall B burst a pipe 48h out. 60 guests, S$2,000 emergency cap, and Dr. Priya's
              delayed flight lands at 6:45 PM.
            </p>
            <div className="ms-meta">
              <span><Users size={12} /> 60 guests</span>
              <span><Wallet size={12} /> S$2,000 cap</span>
              <span style={{ color: "var(--excellent)", fontWeight: 700 }}>
                Play <ArrowRight size={12} style={{ verticalAlign: "-2px" }} />
              </span>
            </div>
          </button>

          <button
            className="ms-tile"
            onClick={() => onStartMission(MISSION_2_SNAPSHOT, DEFAULT_CARDS)}
          >
            <div className="ms-tile-top">
              <span className="status-pill">Mission 2</span>
              <Play size={16} />
            </div>
            <h3>100-Guest Hackathon Surge</h3>
            <p>
              25 surprise walk-ins pushed attendance to 100. Your room seats 75, the Lead Judge
              arrives late, and security locks up at 9:30 PM.
            </p>
            <div className="ms-meta">
              <span><Users size={12} /> 100 guests</span>
              <span><Wallet size={12} /> S$2,400 cap</span>
              <span style={{ color: "var(--excellent)", fontWeight: 700 }}>
                Play <ArrowRight size={12} style={{ verticalAlign: "-2px" }} />
              </span>
            </div>
          </button>
        </div>

        <div className="ms-custom">
          <div style={{ display: "flex", alignItems: "center", gap: 6, marginBottom: 8 }}>
            <Sparkles size={15} color="#0f766e" />
            <strong style={{ fontSize: 14 }}>Create Your Own Playable 2D Mission with Gemini</strong>
          </div>
          <textarea
            className="textarea"
            rows={3}
            value={rawText}
            onChange={(e) => setRawText(e.target.value)}
            placeholder="Paste any messy emails, group chat panic, or event constraints — Gemini will synthesize a brand-new playable 2D venue level + custom Tactical Cards..."
          />
          <div style={{ display: "flex", gap: 8, marginTop: 8, flexWrap: "wrap" }}>
            <input
              className="input"
              style={{ flex: 1, minWidth: 220 }}
              value={goal}
              onChange={(e) => setGoal(e.target.value)}
              placeholder="Optional goal (e.g. Keep under S$1,800 and finish before 10 PM)"
            />
            <button
              className="btn btn-teal"
              disabled={generating || !rawText.trim()}
              onClick={handleGenerate}
            >
              <Sparkles size={14} />
              {generating ? "Gemini Building Level…" : "Generate Playable Mission"}
            </button>
          </div>
          {error && <div style={{ color: "var(--blunder)", fontSize: 12.5, marginTop: 6 }}>{error}</div>}
        </div>
      </div>
    </div>
  );
}
