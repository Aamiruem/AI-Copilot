// API client: auth headers, transparent refresh-token rotation, SSE chat streaming.
import { useAuth } from "@/stores/auth";

export const API_URL = process.env.NEXT_PUBLIC_API_URL || "http://localhost:8000/api";

export class ApiError extends Error {
  constructor(message, status) {
    super(message);
    this.status = status;
  }
}

let refreshing = null;
async function refreshTokens() {
  const { refreshToken, setTokens, logout } = useAuth.getState();
  if (!refreshToken) throw new ApiError("Session expired", 401);
  refreshing ??= fetch(`${API_URL}/auth/refresh`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ refresh_token: refreshToken }),
  })
    .then(async (r) => {
      if (!r.ok) {
        logout();
        throw new ApiError("Session expired", 401);
      }
      const t = await r.json();
      setTokens(t.access_token, t.refresh_token);
    })
    .finally(() => (refreshing = null));
  return refreshing;
}

async function errorFrom(res) {
  let detail = res.statusText;
  try {
    const j = await res.json();
    detail = typeof j.detail === "string" ? j.detail : j.detail?.[0]?.msg || detail;
  } catch {}
  return new ApiError(detail || "Request failed", res.status);
}

export async function request(path, { method = "GET", body, form, raw, signal, retry = true } = {}) {
  const headers = {};
  const token = useAuth.getState().accessToken;
  if (token) headers.Authorization = `Bearer ${token}`;
  if (body !== undefined) headers["Content-Type"] = "application/json";
  let res;
  try {
    res = await fetch(`${API_URL}${path}`, {
      method,
      headers,
      signal,
      body: form ?? (body !== undefined ? JSON.stringify(body) : undefined),
    });
  } catch (e) {
    if (e.name === "AbortError") throw e;
    throw new ApiError("Cannot reach the server. Check your connection.", 0);
  }
  if (res.status === 401 && retry && useAuth.getState().refreshToken && !path.startsWith("/auth/")) {
    await refreshTokens();
    return request(path, { method, body, form, raw, signal, retry: false });
  }
  if (!res.ok) throw await errorFrom(res);
  if (raw) return res;
  if (res.status === 204) return null;
  return res.json();
}

export const api = {
  login: (email, password) => request("/auth/login", { method: "POST", body: { email, password } }),
  register: (email, password, full_name) =>
    request("/auth/register", { method: "POST", body: { email, password, full_name } }),
  forgot: (email) => request("/auth/forgot-password", { method: "POST", body: { email } }),
  reset: (token, new_password) => request("/auth/reset-password", { method: "POST", body: { token, new_password } }),
  verify: (token) => request("/auth/verify-email", { method: "POST", body: { token } }),
  me: () => request("/auth/me"),
  updateMe: (data) => request("/auth/me", { method: "PATCH", body: data }),
  models: () => request("/models"),
  conversations: (q) => request(`/conversations${q ? `?q=${encodeURIComponent(q)}` : ""}`),
  conversation: (id) => request(`/conversations/${id}`),
  renameConversation: (id, title) => request(`/conversations/${id}`, { method: "PATCH", body: { title } }),
  deleteConversation: (id) => request(`/conversations/${id}`, { method: "DELETE" }),
  feedback: (mid, value) => request(`/conversations/messages/${mid}/feedback`, { method: "POST", body: { value } }),
  documents: () => request("/documents"),
  uploadDocuments: (files) => {
    const form = new FormData();
    [...files].forEach((f) => form.append("files", f));
    return request("/documents", { method: "POST", form });
  },
  deleteDocument: (id) => request(`/documents/${id}`, { method: "DELETE" }),
  reindexDocument: (id) => request(`/documents/${id}/reindex`, { method: "POST" }),
  analytics: () => request("/analytics/me"),
  adminStats: () => request("/admin/stats"),
};

export async function downloadExport(id, format) {
  const res = await request(`/conversations/${id}/export?format=${format}`, { raw: true });
  const blob = await res.blob();
  const name = /filename="(.+)"/.exec(res.headers.get("content-disposition") || "")?.[1] || `chat.${format}`;
  const a = Object.assign(document.createElement("a"), { href: URL.createObjectURL(blob), download: name });
  a.click();
  URL.revokeObjectURL(a.href);
}

// Streams /chat/stream and calls handlers.onEvent(event, data) for each SSE event.
export async function streamChat(payload, { signal, onEvent }) {
  const res = await request("/chat/stream", { method: "POST", body: payload, raw: true, signal });
  const reader = res.body.getReader();
  const decoder = new TextDecoder();
  let buffer = "";
  while (true) {
    const { value, done } = await reader.read();
    if (done) break;
    buffer += decoder.decode(value, { stream: true });
    let idx;
    while ((idx = buffer.indexOf("\n\n")) !== -1) {
      const block = buffer.slice(0, idx);
      buffer = buffer.slice(idx + 2);
      let event = "message";
      let data = "";
      for (const line of block.split("\n")) {
        if (line.startsWith("event: ")) event = line.slice(7);
        else if (line.startsWith("data: ")) data += line.slice(6);
      }
      if (data) onEvent(event, JSON.parse(data));
    }
  }
}
