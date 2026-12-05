import type { ActionDispatchItem, SamplePackMeta, SituationState } from "./types";

async function jsonFetch<T>(url: string, init?: RequestInit): Promise<T> {
  const resp = await fetch(url, {
    headers: { "Content-Type": "application/json", ...(init?.headers || {}) },
    ...init,
  });
  if (!resp.ok) {
    const txt = await resp.text();
    throw new Error(txt || `HTTP ${resp.status}`);
  }
  return resp.json() as Promise<T>;
}

export const api = {
  health: () => jsonFetch<Record<string, unknown>>("/api/health"),
  listPacks: () => jsonFetch<{ packs: SamplePackMeta[] }>("/api/packs"),
  createSession: () => jsonFetch<SituationState>("/api/sessions", { method: "POST" }),
  getSession: (id: string) => jsonFetch<SituationState>(`/api/sessions/${id}`),

  ingestText: (
    sessionId: string,
    artifacts: { source_type: string; label: string; content: string }[],
    userIntent: string
  ) =>
    jsonFetch<SituationState>(`/api/sessions/${sessionId}/ingest`, {
      method: "POST",
      body: JSON.stringify({ artifacts, user_intent: userIntent }),
    }),

  uploadFile: async (sessionId: string, file: File, userIntent: string): Promise<SituationState> => {
    const fd = new FormData();
    fd.append("file", file);
    fd.append("user_intent", userIntent);
    const resp = await fetch(`/api/sessions/${sessionId}/upload`, { method: "POST", body: fd });
    if (!resp.ok) throw new Error(await resp.text());
    return resp.json() as Promise<SituationState>;
  },

  loadPack: (sessionId: string, packId: string, userIntent = "") =>
    jsonFetch<SituationState>(`/api/sessions/${sessionId}/load-pack`, {
      method: "POST",
      body: JSON.stringify({ pack_id: packId, user_intent: userIntent }),
    }),

  injectUpdate: (sessionId: string, packId: string) =>
    jsonFetch<SituationState>(
      `/api/sessions/${sessionId}/inject-update?pack_id=${encodeURIComponent(packId)}`,
      { method: "POST" }
    ),

  updateConstraint: (sessionId: string, constraintId: string, value: number | boolean | string) =>
    jsonFetch<SituationState>(`/api/sessions/${sessionId}/constraints`, {
      method: "POST",
      body: JSON.stringify({ constraint_id: constraintId, value, source: "UI" }),
    }),

  resolveConflict: (sessionId: string, conflictId: string, resolution: string) =>
    jsonFetch<SituationState>(`/api/sessions/${sessionId}/conflicts/resolve`, {
      method: "POST",
      body: JSON.stringify({ conflict_id: conflictId, resolution, source: "UI" }),
    }),

  selectOption: (sessionId: string, optionId: string) =>
    jsonFetch<SituationState>(`/api/sessions/${sessionId}/options/select`, {
      method: "POST",
      body: JSON.stringify({ option_id: optionId, source: "UI" }),
    }),

  redirectAgent: (
    sessionId: string,
    agentId: string,
    directive: string,
    action: "redirect" | "pause" | "rerun" = "redirect"
  ) =>
    jsonFetch<SituationState>(`/api/sessions/${sessionId}/agents/redirect`, {
      method: "POST",
      body: JSON.stringify({ agent_id: agentId, directive, action, source: "UI" }),
    }),

  dispatchAction: (
    sessionId: string,
    payload: {
      action_id: string;
      subject?: string;
      body?: string;
      recipient?: string;
      webhook_url?: string;
    }
  ) =>
    jsonFetch<ActionDispatchItem>(`/api/sessions/${sessionId}/actions/dispatch`, {
      method: "POST",
      body: JSON.stringify(payload),
    }),

  sendTextCommand: (sessionId: string, command: string) =>
    jsonFetch<{ reply: string; operations: unknown[] }>(`/api/sessions/${sessionId}/voice-command`, {
      method: "POST",
      body: JSON.stringify({ command }),
    }),
};
