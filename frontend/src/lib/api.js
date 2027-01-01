// API client: server URL, JWT session handling (auto-refresh), REST helper and WebSocket helpers.
//
// Tokens: the short-lived access token lives only in memory. The refresh token is kept in
// localStorage so sessions survive reloads; the server rotates it on every use and revokes the
// whole session if an old one is replayed.

const BASE_KEY = 'copilot.apiBase'
const REFRESH_KEY = 'copilot.refresh'
// The first online server is gone. A copy of the site built for it, or a browser that remembers it, uses the new one.
const RETIRED = /\/\/aamir-ai-api\.onrender\.com/i
const ONLINE_BASE = 'https://autopilot-api-one.vercel.app'
const BUILT_BASE = import.meta.env.VITE_API_BASE || 'http://127.0.0.1:8000'
const DEFAULT_BASE = RETIRED.test(BUILT_BASE) ? ONLINE_BASE : BUILT_BASE

function storageGet(key) {
  try {
    return localStorage.getItem(key)
  } catch {
    return null
  }
}

function storageSet(key, value) {
  try {
    if (value == null) localStorage.removeItem(key)
    else localStorage.setItem(key, value)
  } catch {
    /* storage unavailable (private mode): session lasts until reload */
  }
}

const LOOPBACK = /^(localhost|127(\.\d+){3}|\[?::1\]?|0\.0\.0\.0)$/i

function isLoopbackUrl(url) {
  try {
    return LOOPBACK.test(new URL(url).hostname)
  } catch {
    return false
  }
}

function pageIsLocal() {
  try {
    return LOOPBACK.test(window.location.hostname)
  } catch {
    return true
  }
}

export function getApiBase() {
  let saved = storageGet(BASE_KEY)
  // A localhost server saved while developing can never be reached from the deployed site (the
  // visitor's own machine is not running the API), so drop it and fall back to the built-in default.
  if (saved && isLoopbackUrl(saved) && !pageIsLocal()) {
    storageSet(BASE_KEY, null)
    saved = null
  }
  if (saved && RETIRED.test(saved)) {
    storageSet(BASE_KEY, null)
    saved = null
  }
  return (saved || DEFAULT_BASE).replace(/\/+$/, '')
}

export function setApiBase(url) {
  storageSet(BASE_KEY, url.trim().replace(/\/+$/, '') || null)
}

/** The API is on another computer. A free online server sleeps when unused and needs up to a minute to wake up. */
export const serverIsRemote = () => !isLoopbackUrl(getApiBase())
const WAKE_TIMEOUT = 75000

/** Start waking the online server while the visitor is still reading the public pages. */
export function wakeServer() {
  if (serverIsRemote()) fetch(`${getApiBase()}/health`, { mode: 'no-cors' }).catch(() => {})
}

export class ApiError extends Error {
  constructor(message, status, retryAfter = 0) {
    super(message)
    this.status = status
    this.retryAfter = retryAfter // seconds, when the server says how long to wait
  }
}

// --------------------------------------------------------------- session
const session = { accessToken: null, user: null }
const listeners = new Set()

export function onSessionChange(fn) {
  listeners.add(fn)
  return () => listeners.delete(fn)
}

function setSession(data) {
  session.accessToken = data?.access_token || null
  session.user = data?.user || null
  if (data?.refresh_token !== undefined) storageSet(REFRESH_KEY, data?.refresh_token || null)
  listeners.forEach((fn) => fn(session.user))
}

export function currentUser() {
  return session.user
}

let refreshing = null
/** Last time the server could not be reached (or did not answer in time) while restoring a session. */
export let serverUnreachable = false

/**
 * fetch() that gives up after `ms` milliseconds, so a stuck server can never leave the app waiting forever.
 * A caller's own AbortSignal still works. Rejects with an Error whose name is 'TimeoutError' on timeout.
 */
export async function fetchWithTimeout(url, { timeout = 15000, signal, ...init } = {}) {
  if (!timeout) return fetch(url, { ...init, signal })
  const ctl = new AbortController()
  let timedOut = false
  const timer = setTimeout(() => {
    timedOut = true
    ctl.abort()
  }, timeout)
  const forward = () => ctl.abort()
  signal?.addEventListener('abort', forward, { once: true })
  try {
    return await fetch(url, { ...init, signal: ctl.signal })
  } catch (err) {
    if (timedOut) {
      const e = new Error(`The server did not answer within ${Math.round(timeout / 1000)} seconds.`)
      e.name = 'TimeoutError'
      throw e
    }
    throw err
  } finally {
    clearTimeout(timer)
    signal?.removeEventListener('abort', forward)
  }
}

async function refreshSession() {
  const token = storageGet(REFRESH_KEY)
  if (!token) return false
  // single-flight: concurrent 401s share one refresh (a second use of the same token would be "reuse")
  refreshing ??= (async () => {
    try {
      const res = await fetchWithTimeout(`${getApiBase()}/api/auth/refresh`, {
        timeout: serverIsRemote() ? WAKE_TIMEOUT : 10000,
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ refresh_token: token }),
      })
      if (!res.ok) {
        if (res.status === 401) setSession({ refresh_token: null })
        return false
      }
      serverUnreachable = false
      setSession(await res.json())
      return true
    } catch {
      serverUnreachable = true // keep the stored token: the session may still be valid once the server is back
      return false
    } finally {
      refreshing = null
    }
  })()
  return refreshing
}

/** Restore a session from the stored refresh token. Returns the user or null. */
export async function restoreSession() {
  return (await refreshSession()) ? session.user : null
}

export async function freshAccessToken() {
  if (!session.accessToken) await refreshSession()
  return session.accessToken
}

/**
 * Returns { user } when signed in, { verification } when a one-time code must be entered first,
 * or { mfa } when two-step verification is on (then call verifyMfa with mfa.mfa_token).
 */
function adoptAuthResult(data) {
  if (data?.verification_required) return { verification: data }
  if (data?.mfa_required) return { mfa: data }
  setSession(data)
  return { user: data.user }
}

async function authPost(path, body) {
  return adoptAuthResult(await request(path, { method: 'POST', json: body, auth: false }))
}

/** Second sign-in step: a 6-digit authenticator code or a recovery code. */
export async function verifyMfa(mfaToken, code) {
  const data = await request('/api/auth/mfa/verify', {
    method: 'POST',
    json: { mfa_token: mfaToken, code },
    auth: false,
  })
  setSession(data)
  return data.user
}

// --------------------------------------------------------- Google sign-in
/** Where the browser goes to start "Continue with Google" (the API redirects to Google, then back here). */
export function googleSignInUrl() {
  const back = `${window.location.origin}${window.location.pathname}`
  return `${getApiBase()}/api/auth/oauth/google/start?return_to=${encodeURIComponent(back)}`
}

/**
 * After Google redirects back, the URL fragment carries a one-time ticket (or an error). Exchange it and
 * remove it from the address bar. Returns null when there is nothing to do.
 */
export async function consumeOAuthRedirect() {
  const hash = window.location.hash.replace(/^#/, '')
  if (!/(^|&)oauth_(ticket|error)=/.test(hash)) return null
  const params = new URLSearchParams(hash)
  window.history.replaceState(window.history.state, '', window.location.pathname + window.location.search)
  if (params.get('oauth_error')) return { error: params.get('oauth_error') }
  const data = await request('/api/auth/oauth/exchange', {
    method: 'POST',
    json: { ticket: params.get('oauth_ticket') },
    auth: false,
  })
  return adoptAuthResult(data)
}

export const login = (email, password) => authPost('/api/auth/login', { email, password })
/** The owner's private link ends in #setup=<code>. The part after # is never sent to a server with the address. */
const codeIn = (text) => (text.match(/(?:^|[#&\s])setup=([\w-]+)/) || [])[1] || ''
// read once at the start, so the code is kept while the visitor moves between pages
export const linkSetupCode = typeof window === 'undefined' ? '' : codeIn(window.location.hash)
/** What was typed or pasted: the code alone, or the whole private link. */
export const cleanSetupCode = (text) => codeIn(text) || text.trim()
export const register = (email, password, name, code = '') =>
  authPost('/api/auth/register', { email, password, name, ...(code && { setup_code: cleanSetupCode(code) }) })
/** The signed-in owner of a new server becomes its Super Admin. */
export const claimOwner = (code) =>
  request('/api/auth/me/claim-owner', { method: 'POST', json: { setup_code: cleanSetupCode(code) } })

/** Use the app without an account: a private, temporary one that ends with the session. */
export const continueAsGuest = () => authPost('/api/auth/guest', {})

// One-time codes: sign in with a code, password reset, email/phone verification.
export const sendCode = (purpose, channel, destination) =>
  request('/api/auth/otp/send', { method: 'POST', json: { purpose, channel, destination }, auth: false })
export const resendCode = (challengeId) =>
  request('/api/auth/otp/resend', { method: 'POST', json: { challenge_id: challengeId }, auth: false })

/** Verify a code. Signs in when the server returns a session; returns the response either way
 * (check `mfa_required` when two-step verification is on). */
export async function verifyCode(challengeId, code, newPassword) {
  const json = { challenge_id: challengeId, code }
  if (newPassword) json.new_password = newPassword
  const data = await request('/api/auth/otp/verify', { method: 'POST', json, auth: false })
  if (data?.access_token) setSession(data)
  return data
}

/** Role-based permission check (the server enforces the same rules). */
export const can = (user, permission) => Boolean(user?.permissions?.includes(permission))

export async function logout() {
  const token = storageGet(REFRESH_KEY)
  setSession({ refresh_token: null })
  if (token) {
    try {
      await request('/api/auth/logout', { method: 'POST', json: { refresh_token: token }, auth: false })
    } catch {
      /* already signed out locally */
    }
  }
}

/** Replace the session after a password change (server returns new tokens). */
export function adoptSession(data) {
  setSession(data)
}

// ------------------------------------------------------------------ REST
async function request(path, { json, form, auth = true, retry = true, headers, timeout, ...rest } = {}) {
  const base = getApiBase()
  // multipart uploads (form) let the browser set the boundary header itself
  const h = form ? { ...(headers || {}) } : { 'Content-Type': 'application/json', ...(headers || {}) }
  if (auth && session.accessToken) h.Authorization = `Bearer ${session.accessToken}`
  let res
  try {
    res = await fetchWithTimeout(`${base}${path}`, {
      ...rest,
      // sign-in style calls are quick; everything else gets a generous safety limit (long jobs stay under it)
      timeout: timeout ?? (auth ? 120000 : serverIsRemote() ? WAKE_TIMEOUT : 20000),
      headers: h,
      body: form ?? (json === undefined ? undefined : JSON.stringify(json)),
    })
  } catch (err) {
    if (err?.name === 'AbortError') throw err // the caller cancelled on purpose
    if (serverIsRemote())
      throw new ApiError('The server did not answer. Check your internet connection and try again in a minute.', 0)
    if (err?.name === 'TimeoutError')
      throw new ApiError(`The server at ${base} is not responding. Restart the backend and try again.`, 0)
    throw new ApiError(`Cannot reach the server at ${base}. Is the backend running?`, 0)
  }
  if (res.status === 401 && auth && retry && (await refreshSession())) {
    return request(path, { json, form, auth, retry: false, headers, timeout, ...rest })
  }
  const text = await res.text()
  let data = null
  try {
    data = text ? JSON.parse(text) : null
  } catch {
    data = text
  }
  if (!res.ok) {
    if (res.status === 401 && auth) setSession({ refresh_token: null })
    const detail = data && typeof data === 'object' && 'detail' in data ? data.detail : res.statusText
    // FastAPI's bare route-miss: the server is up but older than this web app (not yet redeployed)
    if (res.status === 404 && detail === 'Not Found')
      throw new ApiError(
        `The server at ${base} does not have this feature yet (${path.split('?')[0]}). ` +
          'It is running an older version: redeploy the backend.',
        404,
      )
    const message = Array.isArray(detail)
      ? detail.map((d) => `${d.loc?.slice(-1)[0] ?? ''}: ${d.msg}`).join('; ')
      : typeof detail === 'string'
        ? detail
        : JSON.stringify(detail)
    throw new ApiError(message, res.status, Number(res.headers.get('Retry-After')) || 0)
  }
  return data
}

export const api = (path, init) => request(path, init)

/** Authenticated POST that returns binary data (e.g. JARVIS speech audio) as a Blob. */
export async function apiBlob(path, { json, signal, timeout = 30000 } = {}) {
  const go = async (retry) => {
    const headers = { 'Content-Type': 'application/json' }
    if (session.accessToken) headers.Authorization = `Bearer ${session.accessToken}`
    const res = await fetchWithTimeout(`${getApiBase()}${path}`, {
      method: 'POST',
      headers,
      body: JSON.stringify(json ?? {}),
      signal,
      timeout,
    })
    if (res.status === 401 && retry && (await refreshSession())) return go(false)
    if (!res.ok) {
      let detail = res.statusText
      try {
        detail = (await res.json()).detail || detail
      } catch {
        /* not JSON */
      }
      throw new ApiError(detail, res.status)
    }
    return res.blob()
  }
  return go(true)
}

/**
 * Authenticated POST to an NDJSON stream (JARVIS answers word by word). `onEvent` gets every line except the last;
 * resolves with the final `done.result`. A server without the stream route (older deploy) falls back to `fallback`.
 */
export async function apiStream(path, json, { onEvent, signal, fallback } = {}) {
  const go = async (retry) => {
    const headers = { 'Content-Type': 'application/json' }
    if (session.accessToken) headers.Authorization = `Bearer ${session.accessToken}`
    const res = await fetchWithTimeout(`${getApiBase()}${path}`, {
      method: 'POST',
      headers,
      body: JSON.stringify(json ?? {}),
      signal,
      timeout: 30000, // until the first byte; the stream itself may run longer
    })
    if (res.status === 401 && retry && (await refreshSession())) return go(false)
    if ((res.status === 404 || res.status === 405) && fallback) return fallback()
    if (!res.ok || !res.body) {
      let detail = res.statusText
      try {
        detail = (await res.json()).detail || detail
      } catch {
        /* not JSON */
      }
      throw new ApiError(detail, res.status)
    }
    const reader = res.body.getReader()
    const decoder = new TextDecoder()
    let buf = ''
    for (;;) {
      const { value, done } = await reader.read()
      buf += decoder.decode(value || new Uint8Array(), { stream: !done })
      let nl
      while ((nl = buf.indexOf('\n')) >= 0) {
        const line = buf.slice(0, nl).trim()
        buf = buf.slice(nl + 1)
        if (!line) continue
        const ev = JSON.parse(line)
        if (ev.type === 'done') return ev.result
        if (ev.type === 'error') throw new ApiError(ev.detail || 'The answer stream failed.', 500)
        onEvent?.(ev)
      }
      if (done) throw new ApiError('The connection closed before the answer finished.', 502)
    }
  }
  return go(true)
}

/** Authenticated GET returning a Blob (e.g. a call recording to play in an <audio> element). */
export async function getBlob(path) {
  const go = async (retry) => {
    const res = await fetch(`${getApiBase()}${path}`, {
      headers: session.accessToken ? { Authorization: `Bearer ${session.accessToken}` } : {},
    })
    if (res.status === 401 && retry && (await refreshSession())) return go(false)
    if (!res.ok) {
      let detail = `HTTP ${res.status}`
      try {
        detail = (await res.json()).detail || detail
      } catch {
        /* not JSON */
      }
      throw new ApiError(detail, res.status)
    }
    return res.blob()
  }
  return go(true)
}

/** Authenticated download (e.g. conversation export). Saves the file through a temporary link. */
export async function download(path, filename) {
  const go = async (retry) => {
    const res = await fetch(`${getApiBase()}${path}`, {
      headers: session.accessToken ? { Authorization: `Bearer ${session.accessToken}` } : {},
    })
    if (res.status === 401 && retry && (await refreshSession())) return go(false)
    if (!res.ok) throw new ApiError(`Download failed (HTTP ${res.status}).`, res.status)
    return res.blob()
  }
  const blob = await go(true)
  const url = URL.createObjectURL(blob)
  const a = Object.assign(document.createElement('a'), { href: url, download: filename })
  document.body.appendChild(a)
  a.click()
  a.remove()
  setTimeout(() => URL.revokeObjectURL(url), 2000)
}

export async function checkHealth() {
  try {
    const res = await fetchWithTimeout(`${getApiBase()}/health`, { timeout: 6000 })
    return res.ok ? await res.json() : null
  } catch {
    return null
  }
}

// ------------------------------------------------------------ websockets
function wsUrl(path) {
  return getApiBase().replace(/^http/i, 'ws') + path
}

/**
 * Run a chat task with live event streaming over WebSocket: orchestration events plus `token` events
 * carrying the answer as it is written. Pass an AbortSignal to stop the run (its partial answer is kept).
 * Falls back to the REST endpoint (events replayed at the end) if the socket cannot connect.
 */
export async function streamChat(body, onEvent, { signal } = {}) {
  const token = await freshAccessToken()
  return new Promise((resolve, reject) => {
    let ready = false
    let settled = false
    let runId = null
    const fallback = async () => {
      if (settled) return
      settled = true
      const controller = new AbortController()
      signal?.addEventListener('abort', () => controller.abort(), { once: true })
      try {
        const r = await api('/api/chat', { method: 'POST', json: body, signal: controller.signal })
        r.events.forEach(onEvent)
        resolve(r.events[r.events.length - 1])
      } catch (e) {
        reject(signal?.aborted ? new ApiError('Stopped.', 499) : e)
      }
    }
    let ws
    try {
      ws = new WebSocket(wsUrl('/ws/chat'))
    } catch {
      void fallback()
      return
    }
    signal?.addEventListener(
      'abort',
      () => {
        if (ws?.readyState === 1) ws.send(JSON.stringify({ type: 'stop' }))
        else if (runId) void api(`/api/runs/${runId}/cancel`, { method: 'POST' }).catch(() => {})
      },
      { once: true },
    )
    ws.onopen = () => ws.send(JSON.stringify({ type: 'auth', token }))
    ws.onmessage = (msg) => {
      const ev = JSON.parse(msg.data)
      if (ev.type === 'ready') {
        ready = true
        if (signal?.aborted) {
          settled = true
          ws.close()
          reject(new ApiError('Stopped.', 499))
          return
        }
        ws.send(JSON.stringify({ type: 'chat', ...body }))
        return
      }
      if (ev.type === 'pong') return
      if (ev.run_id) runId = ev.run_id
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

/**
 * Live per-user event feed (job updates, notifications) with automatic reconnect.
 * Returns a function that closes the feed.
 */
export function openEventFeed(onEvent, onStatus = () => {}) {
  let ws = null
  let closed = false
  let attempt = 0
  let timer = null
  let ping = null

  const connect = async () => {
    if (closed) return
    const token = await freshAccessToken()
    if (closed) return
    if (!token) {
      // server unreachable (or session ended): keep trying with backoff instead of giving up
      attempt += 1
      timer = setTimeout(connect, Math.min(15000, 500 * 2 ** attempt))
      return
    }
    ws = new WebSocket(wsUrl('/ws/events'))
    ws.onopen = () => ws.send(JSON.stringify({ type: 'auth', token }))
    ws.onmessage = (msg) => {
      const ev = JSON.parse(msg.data)
      if (ev.type === 'ready') {
        attempt = 0
        onStatus('live')
        ping = setInterval(() => ws?.readyState === 1 && ws.send(JSON.stringify({ type: 'ping' })), 25000)
        return
      }
      if (ev.type !== 'pong' && ev.type !== 'error') onEvent(ev)
    }
    ws.onclose = () => {
      clearInterval(ping)
      onStatus('offline')
      if (closed) return
      attempt += 1
      timer = setTimeout(connect, Math.min(15000, 500 * 2 ** attempt)) // backoff; token refreshes on reconnect
      session.accessToken = attempt > 1 ? null : session.accessToken
    }
  }
  void connect()
  return () => {
    closed = true
    clearTimeout(timer)
    clearInterval(ping)
    ws?.close()
  }
}
