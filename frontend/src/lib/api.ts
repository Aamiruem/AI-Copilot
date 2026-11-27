import type { ChatResponse, RunEvent } from './types'

export interface Connection {
  base: string
  key: string
}

const STORE = 'copilot.connection'
const DEFAULTS: Connection = {
  base: (import.meta.env.VITE_API_BASE as string | undefined) || 'http://127.0.0.1:8000',
  key: (import.meta.env.VITE_API_KEY as string | undefined) || '',
}

export function getConnection(): Connection {
  try {
    const raw = localStorage.getItem(STORE)
    if (raw) return { ...DEFAULTS, ...JSON.parse(raw) }
  } catch {
    /* storage unavailable */
  }
  return { ...DEFAULTS }
}

export function saveConnection(conn: Connection) {
  try {
    localStorage.setItem(STORE, JSON.stringify({ base: conn.base.replace(/\/+$/, ''), key: conn.key }))
  } catch {
    /* storage unavailable */
  }
}

export class ApiError extends Error {
  constructor(message: string, public status: number) {
    super(message)
  }
}

type Init = Omit<RequestInit, 'body'> & { json?: unknown }

export async function api<T>(path: string, init: Init = {}): Promise<T> {
  const { base, key } = getConnection()
  const { json, headers, ...rest } = init
  let res: Response
  try {
    res = await fetch(`${base}${path}`, {
      ...rest,
      headers: { 'Content-Type': 'application/json', 'X-API-Key': key, ...(headers || {}) },
      body: json === undefined ? undefined : JSON.stringify(json),
    })
  } catch {
    throw new ApiError(`Cannot reach the backend at ${base}. Is it running?`, 0)
  }
  const text = await res.text()
  const data = text ? safeParse(text) : null
  if (!res.ok) {
    const detail = data && typeof data === 'object' && 'detail' in data ? (data as any).detail : res.statusText
    throw new ApiError(typeof detail === 'string' ? detail : JSON.stringify(detail), res.status)
  }
  return data as T
}

function safeParse(text: string): unknown {
  try {
    return JSON.parse(text)
  } catch {
    return text
  }
}

export async function checkHealth(): Promise<Record<string, any> | null> {
  try {
    const res = await fetch(`${getConnection().base}/health`)
    return res.ok ? await res.json() : null
  } catch {
    return null
  }
}

export interface ChatBody {
  message: string
  agent: string
  conversation_id: string | null
}

/**
 * Run a chat task with live event streaming over WebSocket.
 * Falls back to the REST endpoint (events replayed at the end) if the socket cannot connect.
 */
export function streamChat(body: ChatBody, onEvent: (e: RunEvent) => void): Promise<RunEvent> {
  const { base, key } = getConnection()
  return new Promise((resolve, reject) => {
    let ready = false
    let settled = false

    const fallback = async () => {
      if (settled) return
      settled = true
      try {
        const r = await api<ChatResponse>('/api/chat', { method: 'POST', json: body })
        r.events.forEach(onEvent)
        resolve(r.events[r.events.length - 1])
      } catch (e) {
        reject(e)
      }
    }

    let ws: WebSocket
    try {
      ws = new WebSocket(base.replace(/^http/i, 'ws') + '/ws/chat')
    } catch {
      void fallback()
      return
    }
    ws.onopen = () => ws.send(JSON.stringify({ type: 'auth', api_key: key }))
    ws.onmessage = (msg) => {
      const ev = JSON.parse(msg.data) as RunEvent
      if (ev.type === 'ready') {
        ready = true
        ws.send(JSON.stringify({ type: 'chat', ...body }))
        return
      }
      if (ev.type === 'pong') return
      if (ev.type === 'error' && !ev.run_id) {
        settled = true
        ws.close()
        reject(new ApiError(ev.data?.message || 'Request rejected', ready ? 400 : 401))
        return
      }
      onEvent(ev)
      if (ev.type === 'final') {
        settled = true
        ws.close()
        resolve(ev)
      }
    }
    ws.onerror = () => {
      if (!ready) void fallback()
    }
    ws.onclose = () => {
      if (settled) return
      if (!ready) void fallback()
      else {
        settled = true
        reject(new ApiError('Connection closed while the run was in progress.', 0))
      }
    }
  })
}
