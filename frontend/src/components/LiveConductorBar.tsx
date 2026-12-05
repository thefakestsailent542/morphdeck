import { useState } from "react";
import { Camera, CameraOff, Mic, MicOff, PhoneOff, Radio, Send, Volume2 } from "lucide-react";
import type { RadioState } from "../hooks/useGeminiLive";

interface Props {
  connected: boolean;
  connecting: boolean;
  muted: boolean;
  cameraOn: boolean;
  radioState: RadioState;
  micLevel: number;
  userTranscript: string;
  modelTranscript: string;
  lastToolEvent: string;
  error: string | null;
  onConnect: () => Promise<void>;
  onDisconnect: () => void;
  onToggleMute: () => void;
  onToggleCamera: () => Promise<void>;
  onSendCommand: (cmd: string) => Promise<void>;
}

const STATE_LABEL: Record<RadioState, string> = {
  disconnected: "Radio Offline",
  connecting: "Tuning Channel...",
  listening: "Listening",
  thinking: "Processing Order",
  speaking: "Ops Speaking",
};

export function LiveConductorBar({
  connected,
  connecting,
  muted,
  cameraOn,
  radioState,
  micLevel,
  userTranscript,
  modelTranscript,
  lastToolEvent,
  error,
  onConnect,
  onDisconnect,
  onToggleMute,
  onToggleCamera,
  onSendCommand,
}: Props) {
  const [cmd, setCmd] = useState("");
  const [busy, setBusy] = useState(false);

  const submit = async () => {
    const trimmed = cmd.trim();
    if (!trimmed || busy) return;
    setBusy(true);
    setCmd("");
    try {
      await onSendCommand(trimmed);
    } finally {
      setBusy(false);
    }
  };

  // Real 5-bar mic activity equalizer scaled from live RMS micLevel
  const barMultipliers = [0.45, 0.8, 1.0, 0.75, 0.5];

  return (
    <div className="radio-console">
      <div className="radio-row">
        {!connected ? (
          <button className="btn btn-primary" disabled={connecting} onClick={onConnect}>
            <Radio size={15} />
            {connecting ? "Opening Ops Radio..." : "Open Ops Radio (Gemini Live)"}
          </button>
        ) : (
          <>
            <button
              className={`btn ${muted ? "btn-amber" : "btn-success"}`}
              onClick={onToggleMute}
              title={muted ? "Unmute microphone" : "Mute microphone"}
            >
              {muted ? <MicOff size={15} /> : <Mic size={15} />}
              {muted ? "Muted" : "Mic Live"}
            </button>
            <button className="btn btn-danger" onClick={onDisconnect} title="Disconnect Ops Radio">
              <PhoneOff size={15} />
            </button>
            <button
              className={`btn ${cameraOn ? "btn-success" : ""}`}
              onClick={onToggleCamera}
              title="Share live camera view with Ops Radio"
            >
              {cameraOn ? <CameraOff size={15} /> : <Camera size={15} />}
            </button>
          </>
        )}

        <span className={`pill ${radioState}`}>
          {radioState === "speaking" ? <Volume2 size={12} /> : <Radio size={12} />}
          {STATE_LABEL[radioState]}
        </span>

        {connected && (
          <div className="eq-bars" aria-label="Live microphone activity">
            {barMultipliers.map((m, i) => {
              const h = muted ? 4 : Math.max(4, Math.round(4 + micLevel * 18 * m));
              return (
                <div
                  key={i}
                  className="eq-bar"
                  style={{
                    height: h,
                    background: radioState === "speaking" ? "#10b981" : "#22d3ee",
                  }}
                />
              );
            })}
          </div>
        )}

        <input
          className="input"
          style={{ flex: 1, minWidth: 220, padding: "8px 12px", fontSize: 13 }}
          placeholder={
            connected
              ? "Speak naturally on Ops Radio (e.g. 'Budget dropped to $1,500') or type an order..."
              : "Open Ops Radio to speak, or type a direct command (e.g. 'Budget dropped to 1500')"
          }
          value={cmd}
          onChange={(e) => setCmd(e.target.value)}
          onKeyDown={(e) => e.key === "Enter" && submit()}
        />

        <button className="btn" disabled={busy || !cmd.trim()} onClick={submit} title="Send order">
          <Send size={14} />
        </button>
      </div>

      {(userTranscript || modelTranscript || lastToolEvent || error) && (
        <div className="radio-transcript">
          <div style={{ display: "flex", gap: 14, flexWrap: "wrap", alignItems: "center" }}>
            {userTranscript && (
              <span>
                <strong style={{ color: "#22d3ee" }}>COMMANDER:</strong> {userTranscript}
              </span>
            )}
            {modelTranscript && (
              <span>
                <strong style={{ color: "#6ee7b7" }}>OPS RADIO:</strong> {modelTranscript}
              </span>
            )}
          </div>
          <div style={{ display: "flex", gap: 8, alignItems: "center", flexShrink: 0 }}>
            {lastToolEvent && <span className="pill done">ORDER: {lastToolEvent}</span>}
            {error && <span className="pill high">{error}</span>}
          </div>
        </div>
      )}
    </div>
  );
}
