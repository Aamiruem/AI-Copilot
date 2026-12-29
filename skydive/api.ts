export interface TelemetrySnapshot {
  timestamp: string;
  cpu_percent: number;
  cpu_per_core: number[];
  cpu_count: number;
  memory_percent: number;
  memory_used_gb: number;
  memory_total_gb: number;
  disk_percent: number;
  disk_free_gb: number;
  disk_total_gb: number;
  net_sent_kbps: number;
  net_recv_kbps: number;
  process_count: number;
  battery: {
    percent: number;
    plugged_in: boolean;
    secs_left: number | null;
  } | null;
  anomaly_score: number;
  is_anomaly: boolean;
  anomaly_reasons: string[];
  health_score: number;
}

export interface TelemetryForecast {
  steps: number;
  cpu_forecast: number[];
  memory_forecast: number[];
  cpu_trend: string;
  memory_trend: string;
  model: string;
}

export interface ProcessItem {
  pid: number;
  name: string;
  cpu_percent: number;
  memory_percent: number;
  memory_mb: number;
  status: string;
  ml_profile: string;
  detail?: string;
}

export interface Place {
  name: string;
  path: string;
}

export interface FileScan {
  directory: string;
  dry_run: boolean;
  total_files: number;
  moved: number;
  undo_id: string | null;
  category_breakdown: Record<string, number>;
  files: Array<{
    name: string;
    path: string;
    size_kb: number;
    extension: string;
    category: string;
    confidence: number;
    suggested_folder: string;
    moved_to: string | null;
  }>;
  errors: string[];
}

export interface CommandAuditItem {
  id: string;
  command: string;
  source?: string;
  risk_level: "safe" | "moderate" | "high" | "blocked";
  risk_reason: string;
  status: string;
  stdout: string;
  stderr: string;
  exit_code: number | null;
  duration_ms?: number | null;
  created_at?: string;
  requires_approval?: boolean;
}

export interface WorkflowItem {
  id: string;
  name: string;
  description: string;
  category: string;
  trigger_type: string;
  interval_minutes: number;
  action_type: string;
  action_config: Record<string, unknown>;
  enabled: boolean;
  last_run_at: string | null;
  next_run_at: string | null;
  run_count: number;
}

export interface WorkflowRunItem {
  id: number;
  workflow_id: string;
  workflow_name: string;
  category: string;
  status: string;
  summary: string;
  started_at: string;
  finished_at: string;
}

export interface EngagementPrediction {
  score: number;
  tier: string;
  breakdown: Record<string, unknown>;
  suggestions: string[];
  model: string;
}

export interface SocialVariant {
  variant: number;
  tone: string;
  platform: string;
  content: string;
  recommended_hour: number;
  engine: string;
  prediction: EngagementPrediction;
}

export interface SocialPost {
  id: string;
  platform: string;
  topic: string;
  content: string;
  hashtags: string[];
  media_type: string;
  predicted_score: number;
  score_breakdown: EngagementPrediction;
  status: string;
  scheduled_at: string | null;
  published_at: string | null;
  connector_id: string;
  delivery_mode: string;
  delivery_log: string;
  created_at: string;
}

export interface SocialConnector {
  id: string;
  name: string;
  platform: string;
  connector_type: string;
  config: Record<string, unknown>;
  enabled: boolean;
}

export interface RagDocument {
  id: string;
  title: string;
  source_path: string;
  category: string;
  chunk_count: number;
  char_count: number;
  cluster_id: number;
  indexed_at: string;
}

export interface RagResult {
  doc_id: string;
  title: string;
  source_path: string;
  category: string;
  chunk_index: number;
  score: number;
  snippet: string;
}

export interface ChatMessage {
  id: number;
  session_id: string;
  role: "user" | "assistant";
  content: string;
  intent: string | null;
  confidence: number | null;
  metadata: {
    engine?: string;
    action_type?: string;
    action_data?: Record<string, unknown>;
    intent_scores?: Record<string, number>;
    voice?: boolean;
  };
  created_at: string;
}

async function request<T>(path: string, init?: RequestInit): Promise<T> {
  const res = await fetch(path, {
    headers: { "Content-Type": "application/json", ...(init?.headers || {}) },
    ...init,
  });
  if (!res.ok) {
    let msg = `Request failed (${res.status})`;
    try {
      const err = await res.json();
      if (err?.detail) msg = String(err.detail);
    } catch {
      // ignore non-json error body
    }
    throw new Error(msg);
  }
  return res.json() as Promise<T>;
}

export const api = {
  // Telemetry & PC
  getTelemetry: () =>
    request<{ snapshot: TelemetrySnapshot; forecast: TelemetryForecast }>("/api/system/telemetry"),
  getTelemetryHistory: () =>
    request<{ items: TelemetrySnapshot[] }>("/api/system/telemetry/history"),
  getProcesses: () => request<{ processes: ProcessItem[] }>("/api/system/processes"),
  terminateProcess: (pid: number, name: string) =>
    request<{ pid: number; name: string; status: string }>(
      `/api/system/processes/${pid}/terminate?name=${encodeURIComponent(name)}`,
      { method: "POST" }
    ),
  getApps: () => request<{ apps: string[] }>("/api/system/apps"),
  launchApp: (app: string) =>
    request<{ app: string; pid: number; status: string }>("/api/system/apps/launch", {
      method: "POST",
      body: JSON.stringify({ app }),
    }),
  classifyCommand: (command: string) =>
    request<{ command: string; risk_level: string; risk_reason: string }>(
      "/api/system/commands/classify",
      { method: "POST", body: JSON.stringify({ command }) }
    ),
  runCommand: (command: string, confirmed = false) =>
    request<CommandAuditItem>("/api/system/commands", {
      method: "POST",
      body: JSON.stringify({ command, confirmed }),
    }),
  approveCommand: (cmdId: string) =>
    request<CommandAuditItem>(`/api/system/commands/${cmdId}/approve`, { method: "POST" }),
  rejectCommand: (cmdId: string) =>
    request<CommandAuditItem>(`/api/system/commands/${cmdId}/reject`, { method: "POST" }),
  getCommandAudit: () => request<{ items: CommandAuditItem[] }>("/api/system/commands/audit"),
  scanFiles: (directory?: string, dry_run = true) =>
    request<FileScan>("/api/system/files/scan", {
      method: "POST",
      body: JSON.stringify({ directory: directory || null, dry_run }),
    }),

  getPlaces: () => request<{ places: Place[] }>("/api/system/files/places"),
  undoFiles: (id: string) =>
    request<{ restored: number; errors: string[]; can_retry: boolean }>(`/api/system/files/undo/${id}`, {
      method: "POST",
    }),

  // Workflows
  getWorkflows: () =>
    request<{ workflows: WorkflowItem[]; runs: WorkflowRunItem[] }>("/api/workflows"),
  createWorkflow: (payload: {
    name: string;
    description: string;
    category: string;
    interval_minutes: number;
    action_type: string;
    action_config: Record<string, unknown>;
  }) =>
    request<WorkflowItem>("/api/workflows", { method: "POST", body: JSON.stringify(payload) }),
  toggleWorkflow: (id: string, enabled: boolean) =>
    request<WorkflowItem>(`/api/workflows/${id}`, {
      method: "PATCH",
      body: JSON.stringify({ enabled }),
    }),
  runWorkflowNow: (id: string) =>
    request<{ workflow_id: string; status: string; summary: string }>(`/api/workflows/${id}/run`, {
      method: "POST",
    }),
  deleteWorkflow: (id: string) =>
    request<{ deleted: boolean }>(`/api/workflows/${id}`, { method: "DELETE" }),

  // Social Studio
  generateSocial: (payload: {
    topic: string;
    platform: string;
    tone: string;
    goal: string;
    media_type: string;
    scheduled_hour?: number | null;
    variants?: number;
  }) =>
    request<{
      topic: string;
      platform: string;
      best_hour: number;
      variants: SocialVariant[];
      heatmap: Array<{ hour: number; label: string; score: number; is_peak: boolean }>;
    }>("/api/social/generate", { method: "POST", body: JSON.stringify(payload) }),
  predictEngagement: (payload: {
    content: string;
    platform: string;
    media_type: string;
    hour: number;
  }) =>
    request<EngagementPrediction>("/api/social/predict", {
      method: "POST",
      body: JSON.stringify(payload),
    }),
  getSocialHeatmap: (platform: string) =>
    request<{
      platform: string;
      hours: Array<{ hour: number; label: string; score: number; is_peak: boolean }>;
    }>(`/api/social/heatmap?platform=${encodeURIComponent(platform)}`),
  getSocialPosts: () => request<{ posts: SocialPost[] }>("/api/social/posts"),
  createSocialPost: (payload: {
    platform: string;
    topic: string;
    content: string;
    media_type: string;
    status: string;
    scheduled_at?: string | null;
    connector_id?: string | null;
  }) =>
    request<SocialPost>("/api/social/posts", { method: "POST", body: JSON.stringify(payload) }),
  updateSocialPost: (id: string, status: string, scheduled_at?: string | null) =>
    request<SocialPost>(`/api/social/posts/${id}`, {
      method: "PATCH",
      body: JSON.stringify({ status, scheduled_at: scheduled_at ?? null }),
    }),
  publishSocialPost: (id: string, connectorId?: string) =>
    request<SocialPost>(
      `/api/social/posts/${id}/publish${connectorId ? `?connector_id=${encodeURIComponent(connectorId)}` : ""}`,
      { method: "POST" }
    ),
  deleteSocialPost: (id: string) =>
    request<{ deleted: boolean }>(`/api/social/posts/${id}`, { method: "DELETE" }),
  getConnectors: () => request<{ connectors: SocialConnector[] }>("/api/social/connectors"),
  createConnector: (payload: {
    name: string;
    platform: string;
    connector_type: string;
    config: Record<string, unknown>;
  }) =>
    request<SocialConnector>("/api/social/connectors", {
      method: "POST",
      body: JSON.stringify(payload),
    }),
  testConnector: (id: string) =>
    request<{ ok: boolean; log: string }>(`/api/social/connectors/${id}/test`, { method: "POST" }),
  deleteConnector: (id: string) =>
    request<{ deleted: boolean }>(`/api/social/connectors/${id}`, { method: "DELETE" }),

  // RAG
  getRagDocs: () =>
    request<{
      documents: RagDocument[];
      stats: { document_count: number; chunk_count: number; lsa_dimensions: number; model_type: string };
    }>("/api/rag/documents"),
  indexRagNote: (title: string, content: string, category = "Documents & Notes") =>
    request<{ document: RagDocument }>("/api/rag/documents", {
      method: "POST",
      body: JSON.stringify({ title, content, category }),
    }),
  indexRagDirectory: (directory?: string) =>
    request<{ indexed_count: number; skipped_count: number }>("/api/rag/index-directory", {
      method: "POST",
      body: JSON.stringify({ directory: directory || null }),
    }),
  deleteRagDoc: (id: string) =>
    request<{ deleted: boolean }>(`/api/rag/documents/${id}`, { method: "DELETE" }),
  queryRag: (question: string) =>
    request<{ query: string; results: RagResult[]; answer: string; engine: string }>("/api/rag/query", {
      method: "POST",
      body: JSON.stringify({ question, top_k: 4 }),
    }),

  // Assistant, ML Stats & Settings
  chatAssistant: (message: string, voice = false) =>
    request<{
      message: ChatMessage;
      intent: string;
      confidence: number;
      scores: Record<string, number>;
      entities: Record<string, unknown>;
      engine: string;
      action_data: Record<string, unknown>;
    }>("/api/assistant/chat", {
      method: "POST",
      body: JSON.stringify({ message, voice, session_id: "default" }),
    }),
  getChatHistory: () => request<{ messages: ChatMessage[] }>("/api/assistant/history"),
  replaceAnswer: (id: number, content: string, engine: string) =>
    request<{ saved: boolean }>(`/api/assistant/messages/${id}`, {
      method: "PUT",
      body: JSON.stringify({ content, engine }),
    }),
  clearChatHistory: () => request<{ cleared: boolean }>("/api/assistant/history", { method: "DELETE" }),
  getMlStats: () => request<Record<string, unknown>>("/api/ml/stats"),
  trainIntent: (text: string, intent: string) =>
    request<Record<string, unknown>>("/api/ml/intent/train", {
      method: "POST",
      body: JSON.stringify({ text, intent }),
    }),
  getSettings: () => request<Record<string, unknown>>("/api/settings"),
  updateSettings: (payload: Record<string, unknown>) =>
    request<Record<string, unknown>>("/api/settings", {
      method: "PUT",
      body: JSON.stringify(payload),
    }),
};
