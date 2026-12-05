import { Sparkles } from "lucide-react";
import type { TacticalCard } from "../strategyData";

interface Props {
  cards: TacticalCard[];
  appliedCardIds: string[];
  inventing: boolean;
  onPlayCard: (card: TacticalCard) => void;
  onInventCard: () => void;
}

export function TacticalCardHand({
  cards,
  appliedCardIds,
  inventing,
  onPlayCard,
  onInventCard,
}: Props) {
  return (
    <div className="card-hand">
      <div className="hand-label">TACTICAL CARDS</div>
      <div className="hand-cards">
        {cards.map((c) => {
          const used = appliedCardIds.includes(c.id);
          return (
            <button
              key={c.id}
              className={`t-card ${used ? "used" : ""} ${c.generated_by_ai ? "ai-card" : ""}`}
              disabled={used}
              onClick={() => onPlayCard(c)}
              title={`${c.description} (Uncertainty: ${c.uncertainty})`}
            >
              <div className="t-card-top">
                <span className="t-card-title">
                  {c.generated_by_ai ? "✨ " : ""}
                  {c.title}
                </span>
                <span className="t-card-cost">
                  {used ? "PLAYED" : c.cost > 0 ? `S$${c.cost}` : "FREE"}
                </span>
              </div>
              <div className="t-card-desc">{c.description}</div>
            </button>
          );
        })}

        <button
          className="t-card invent-card"
          disabled={inventing}
          onClick={onInventCard}
          title="Ask Gemini Flash to invent a brand-new creative strategy card for your current clashes"
        >
          <div className="t-card-top">
            <span className="t-card-title" style={{ display: "inline-flex", alignItems: "center", gap: 4 }}>
              <Sparkles size={13} color="#0f766e" />
              {inventing ? "Inventing…" : "Invent a Card"}
            </span>
          </div>
          <div className="t-card-desc">Ask Gemini for a creative way out</div>
        </button>
      </div>
    </div>
  );
}
