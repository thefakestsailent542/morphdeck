import { useCallback, useEffect, useRef, useState } from "react";

export type RadioState = "disconnected" | "connecting" | "listening" | "thinking" | "speaking";

export interface GameCommand {
  action: "switch_venue" | "move_timeline_event" | "play_tactical_card" | "update_budget_or_guests";
  args: Record<string, unknown>;
}

interface LiveHookResult {
  connected: boolean;
  connecting: boolean;
  speaking: boolean;
  muted: boolean;
  cameraOn: boolean;
  radioState: RadioState;
  micLevel: number;
  userTranscript: string;
  modelTranscript: string;
  lastToolEvent: string;
  error: string | null;
  connect: () => Promise<void>;
  disconnect: () => void;
  toggleMute: () => void;
  toggleCamera: () => Promise<void>;
  sendText: (text: string) => void;
  sendCurveball: (text: string) => void;
  videoRef: React.RefObject<HTMLVideoElement>;
}

/** Downsample native mic Float32 PCM (e.g. 48kHz/44.1kHz) cleanly to 16kHz Int16 PCM. */
function downsampleTo16kInt16(input: Float32Array, inputSampleRate: number): Int16Array {
  if (inputSampleRate === 16000) {
    const out = new Int16Array(input.length);
    for (let i = 0; i < input.length; i++) {
      const s = Math.max(-1, Math.min(1, input[i]));
      out[i] = s < 0 ? s * 0x8000 : s * 0x7fff;
    }
    return out;
  }
  const ratio = inputSampleRate / 16000;
  const newLength = Math.max(1, Math.floor(input.length / ratio));
  const out = new Int16Array(newLength);
  for (let i = 0; i < newLength; i++) {
    const pos = i * ratio;
    const idx = Math.floor(pos);
    const frac = pos - idx;
    const s0 = input[idx] ?? 0;
    const s1 = input[Math.min(idx + 1, input.length - 1)] ?? s0;
    const sample = Math.max(-1, Math.min(1, s0 + (s1 - s0) * frac));
    out[i] = sample < 0 ? sample * 0x8000 : sample * 0x7fff;
  }
  return out;
}

function bytesToBase64(bytes: Uint8Array): string {
  let binary = "";
  const chunk = 0x8000;
  for (let i = 0; i < bytes.length; i += chunk) {
    binary += String.fromCharCode(...bytes.subarray(i, i + chunk));
  }
  return btoa(binary);
}

function base64ToInt16(b64: string): Int16Array {
  const bin = atob(b64);
  const buf = new ArrayBuffer(bin.length);
  const view = new Uint8Array(buf);
  for (let i = 0; i < bin.length; i++) view[i] = bin.charCodeAt(i);
  return new Int16Array(buf);
}

export function useGeminiLive(
  sessionId: string | null,
  onGameCommand?: (cmd: GameCommand) => void
): LiveHookResult {
  const onGameCommandRef = useRef(onGameCommand);
  onGameCommandRef.current = onGameCommand;
  const [radioState, setRadioState] = useState<RadioState>("disconnected");
  const [muted, setMuted] = useState(false);
  const [cameraOn, setCameraOn] = useState(false);
  const [micLevel, setMicLevel] = useState(0);
  const [userTranscript, setUserTranscript] = useState("");
  const [modelTranscript, setModelTranscript] = useState("");
  const [lastToolEvent, setLastToolEvent] = useState("");
  const [error, setError] = useState<string | null>(null);

  const wsRef = useRef<WebSocket | null>(null);
  const micStreamRef = useRef<MediaStream | null>(null);
  const camStreamRef = useRef<MediaStream | null>(null);
  const camIntervalRef = useRef<number | null>(null);
  const inputCtxRef = useRef<AudioContext | null>(null);
  const outputCtxRef = useRef<AudioContext | null>(null);
  const activeSourcesRef = useRef<AudioBufferSourceNode[]>([]);
  const nextPlayTimeRef = useRef<number>(0);
  const mutedRef = useRef<boolean>(false);
  const videoRef = useRef<HTMLVideoElement>(null);

  const stopPlayback = useCallback(() => {
    for (const src of activeSourcesRef.current) {
      try {
        src.stop();
      } catch {
        // already ended
      }
    }
    activeSourcesRef.current = [];
    nextPlayTimeRef.current = 0;
  }, []);

  const stopCamera = useCallback(() => {
    if (camIntervalRef.current) {
      window.clearInterval(camIntervalRef.current);
      camIntervalRef.current = null;
    }
    camStreamRef.current?.getTracks().forEach((t) => t.stop());
    camStreamRef.current = null;
    if (videoRef.current) videoRef.current.srcObject = null;
    setCameraOn(false);
  }, []);

  const disconnect = useCallback(() => {
    stopPlayback();
    stopCamera();
    if (wsRef.current) {
      wsRef.current.onclose = null;
      wsRef.current.close();
      wsRef.current = null;
    }
    micStreamRef.current?.getTracks().forEach((t) => t.stop());
    micStreamRef.current = null;
    inputCtxRef.current?.close().catch(() => {});
    inputCtxRef.current = null;
    outputCtxRef.current?.close().catch(() => {});
    outputCtxRef.current = null;
    mutedRef.current = false;
    setMuted(false);
    setMicLevel(0);
    setRadioState("disconnected");
  }, [stopCamera, stopPlayback]);

  const playPcm24k = useCallback((b64: string) => {
    const ctx = outputCtxRef.current;
    if (!ctx) return;
    if (ctx.state === "suspended") {
      ctx.resume().catch(() => {});
    }
    const int16 = base64ToInt16(b64);
    if (!int16.length) return;

    const float32 = new Float32Array(int16.length);
    for (let i = 0; i < int16.length; i++) float32[i] = int16[i] / 32768;

    const buffer = ctx.createBuffer(1, float32.length, 24000);
    buffer.copyToChannel(float32, 0);

    const src = ctx.createBufferSource();
    src.buffer = buffer;
    src.connect(ctx.destination);

    const now = ctx.currentTime;
    const startAt = Math.max(now + 0.015, nextPlayTimeRef.current);
    src.start(startAt);
    nextPlayTimeRef.current = startAt + buffer.duration;
    activeSourcesRef.current.push(src);
    setRadioState("speaking");

    src.onended = () => {
      activeSourcesRef.current = activeSourcesRef.current.filter((s) => s !== src);
      if (activeSourcesRef.current.length === 0) {
        setRadioState((cur) => (cur === "speaking" ? "listening" : cur));
      }
    };
  }, []);

  const connect = useCallback(async () => {
    if (!sessionId || radioState !== "disconnected") return;
    setError(null);
    setUserTranscript("");
    setModelTranscript("");
    setRadioState("connecting");

    try {
      // 1. Create & resume BOTH AudioContexts inside the user click gesture (fixes browser autoplay mute!)
      const outCtx = new AudioContext({ sampleRate: 24000 });
      await outCtx.resume();
      outputCtxRef.current = outCtx;

      const stream = await navigator.mediaDevices.getUserMedia({
        audio: { channelCount: 1, echoCancellation: true, noiseSuppression: true, autoGainControl: true },
      });
      micStreamRef.current = stream;

      const inCtx = new AudioContext();
      await inCtx.resume();
      inputCtxRef.current = inCtx;

      // 2. Open WebSocket to FastAPI Gemini Live relay
      const proto = window.location.protocol === "https:" ? "wss" : "ws";
      const ws = new WebSocket(`${proto}://${window.location.host}/ws/live/${sessionId}`);
      wsRef.current = ws;

      ws.onopen = () => {
        const source = inCtx.createMediaStreamSource(stream);
        const proc = inCtx.createScriptProcessor(4096, 1, 1);
        const silentGain = inCtx.createGain();
        silentGain.gain.value = 0;

        proc.onaudioprocess = (ev) => {
          const samples = ev.inputBuffer.getChannelData(0);
          if (mutedRef.current) {
            setMicLevel(0);
            return;
          }
          // Compute RMS level for live radio waveform meter
          let sum = 0;
          for (let i = 0; i < samples.length; i++) sum += samples[i] * samples[i];
          const rms = Math.sqrt(sum / samples.length);
          setMicLevel(Math.min(1, rms * 6));

          if (ws.readyState !== WebSocket.OPEN) return;
          const pcm16 = downsampleTo16kInt16(samples, inCtx.sampleRate);
          ws.send(
            JSON.stringify({
              type: "audio",
              data: bytesToBase64(new Uint8Array(pcm16.buffer)),
            })
          );
        };
        source.connect(proc);
        proc.connect(silentGain);
        silentGain.connect(inCtx.destination);
      };

      ws.onmessage = (ev) => {
        const msg = JSON.parse(ev.data);
        if (msg.type === "connected") {
          setRadioState("listening");
        } else if (msg.type === "audio" && msg.data) {
          playPcm24k(msg.data);
        } else if (msg.type === "interrupted") {
          stopPlayback();
          setRadioState("listening");
        } else if (msg.type === "state" && msg.state) {
          setRadioState((cur) => {
            if (msg.state === "listening" && activeSourcesRef.current.length > 0) return cur;
            return msg.state as RadioState;
          });
        } else if (msg.type === "transcript" && msg.text) {
          if (msg.role === "user") {
            setUserTranscript((prev) => (prev + " " + msg.text).trim().slice(-180));
          } else {
            setModelTranscript((prev) => (prev + msg.text).slice(-240));
          }
        } else if (msg.type === "game_command" && msg.action) {
          onGameCommandRef.current?.({ action: msg.action, args: msg.args || {} });
        } else if (msg.type === "tool_executed") {
          setLastToolEvent(`${msg.name}(${JSON.stringify(msg.args)})`);
          setModelTranscript("");
        } else if (msg.type === "error") {
          setError(msg.message || "Gemini Live error");
          disconnect();
        }
      };

      ws.onerror = () => {
        setError("Radio WebSocket connection failed");
        disconnect();
      };
      ws.onclose = () => {
        setRadioState("disconnected");
      };
    } catch (err) {
      setError(err instanceof Error ? err.message : "Microphone permission denied");
      disconnect();
    }
  }, [sessionId, radioState, playPcm24k, stopPlayback, disconnect]);

  const toggleMute = useCallback(() => {
    mutedRef.current = !mutedRef.current;
    setMuted(mutedRef.current);
    if (mutedRef.current) setMicLevel(0);
  }, []);

  const toggleCamera = useCallback(async () => {
    if (cameraOn) {
      stopCamera();
      return;
    }
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ video: { width: 640, height: 360 } });
      camStreamRef.current = stream;
      if (videoRef.current) {
        videoRef.current.srcObject = stream;
        await videoRef.current.play();
      }
      setCameraOn(true);

      const canvas = document.createElement("canvas");
      canvas.width = 640;
      canvas.height = 360;
      const ctx = canvas.getContext("2d");

      camIntervalRef.current = window.setInterval(() => {
        if (!videoRef.current || !ctx || wsRef.current?.readyState !== WebSocket.OPEN) return;
        ctx.drawImage(videoRef.current, 0, 0, 640, 360);
        const dataUrl = canvas.toDataURL("image/jpeg", 0.65);
        const b64 = dataUrl.split(",")[1];
        if (b64) {
          wsRef.current.send(JSON.stringify({ type: "image", mime_type: "image/jpeg", data: b64 }));
        }
      }, 1500);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Camera unavailable");
    }
  }, [cameraOn, stopCamera]);

  const sendText = useCallback((text: string) => {
    if (wsRef.current?.readyState === WebSocket.OPEN) {
      setUserTranscript(text);
      setModelTranscript("");
      wsRef.current.send(JSON.stringify({ type: "text", text }));
    }
  }, []);

  const sendCurveball = useCallback((text: string) => {
    if (wsRef.current?.readyState === WebSocket.OPEN) {
      wsRef.current.send(JSON.stringify({ type: "curveball", text }));
    }
  }, []);

  useEffect(() => () => disconnect(), [disconnect]);

  return {
    connected: radioState !== "disconnected" && radioState !== "connecting",
    connecting: radioState === "connecting",
    speaking: radioState === "speaking",
    muted,
    cameraOn,
    radioState,
    micLevel,
    userTranscript,
    modelTranscript,
    lastToolEvent,
    error,
    connect,
    disconnect,
    toggleMute,
    toggleCamera,
    sendText,
    sendCurveball,
    videoRef,
  };
}
