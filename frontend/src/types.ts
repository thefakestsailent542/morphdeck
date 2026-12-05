export interface SourceArtifact {
  id: string;
  source_type: "email" | "chat" | "document" | "voice" | "image" | "url" | "update";
  label: string;
  content: string;
  mime_type?: string | null;
  added_at: string;
}

export interface ConstraintItem {
  id: string;
  label: string;
  kind: "slider" | "toggle" | "select";
  value: number | boolean | string;
  unit?: string | null;
  min_value?: number | null;
  max_value?: number | null;
  step?: number | null;
  options?: string[] | null;
  affects_agents: string[];
}

export interface ConflictItem {
  id: string;
  title: string;
  severity: "high" | "medium" | "low";
  source_a: string;
  source_b: string;
  description: string;
  status: "open" | "resolved";
  resolution_options: string[];
  chosen_resolution?: string | null;
}

export interface AgentMissionPod {
  id: string;
  name: string;
  role: string;
  agent_type: "scout" | "planner" | "executor";
  status: "idle" | "running" | "needs_input" | "done" | "paused" | "error";
  current_task: string;
  directive: string;
  findings: string[];
  sources: { title: string; url: string }[];
  depends_on: string[];
  last_updated: string;
}

export interface OptionItem {
  id: string;
  title: string;
  subtitle: string;
  metrics: Record<string, string>;
  pros: string[];
  risks: string[];
  source_url?: string | null;
  selected: boolean;
  fits_constraints: boolean;
  conflict_note?: string | null;
}

export interface DependencyStep {
  id: string;
  time_or_order: string;
  title: string;
  owner: string;
  status: "ready" | "at_risk" | "blocked" | "completed";
  note: string;
  depends_on: string[];
}

export interface ActionDispatchItem {
  id: string;
  title: string;
  channel: "webhook" | "email" | "brief" | "calendar";
  recipient: string;
  subject: string;
  body: string;
  calendar_start_iso?: string | null;
  calendar_end_iso?: string | null;
  calendar_location?: string | null;
  status: "draft" | "dispatched" | "failed";
  dispatch_result?: string | null;
  brief_url?: string | null;
  ics_url?: string | null;
}

export interface ActivityLogEntry {
  id: string;
  timestamp: string;
  actor: string;
  message: string;
  level: "info" | "agent" | "conflict" | "action";
}

export interface SituationState {
  session_id: string;
  title: string;
  domain_summary: string;
  objective: string;
  status: "empty" | "analyzing" | "active" | "dispatched";
  artifacts: SourceArtifact[];
  constraints: ConstraintItem[];
  conflicts: ConflictItem[];
  agents: AgentMissionPod[];
  options: OptionItem[];
  sequence: DependencyStep[];
  actions: ActionDispatchItem[];
  module_order: string[];
  activity_log: ActivityLogEntry[];
  published_brief_id?: string | null;
  updated_at: string;
}

export interface SamplePackMeta {
  id: string;
  name: string;
  tagline: string;
  artifact_count: number;
}
