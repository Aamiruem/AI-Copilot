// Jiwa and Freefall desktop agents — client side of /api/desktop-agents/*.
// The backend enforces every rule (computer control on, this machine only, role permission, fixed programs, the
// Gemini key handed only to the agent); these helpers just call it.
import { useCallback, useEffect, useRef, useState } from 'react'
import { api } from './api'

const BASE = '/api/desktop-agents'

export const deskStatus = () => api(`${BASE}/status`)
export const jiwaAction = (action, json) =>
  api(`${BASE}/jiwa/${action}`, { method: 'POST', json, timeout: action === 'close' ? 20000 : 15000 })
export const freefallRun = (json) => api(`${BASE}/freefall/run`, { method: 'POST', json, timeout: 90000 })
export const freefallView = (since = 0) => api(`${BASE}/freefall/run?since=${since}`)
export const freefallAnswer = (yes) => api(`${BASE}/freefall/answer`, { method: 'POST', json: { yes } })
export const freefallStop = () => api(`${BASE}/freefall/stop`, { method: 'POST', timeout: 20000 })
export const freefallModels = () => api(`${BASE}/freefall/models`, { method: 'POST', timeout: 90000 })

/** Polls the desktop-agents status every `every` ms while the page is open. */
export function useDeskStatus(every = 6000) {
  const [status, setStatus] = useState(null)
  const [error, setError] = useState('')
  const alive = useRef(true)

  const refresh = useCallback(async () => {
    try {
      const s = await deskStatus()
      if (alive.current) {
        setStatus(s)
        setError('')
      }
      return s
    } catch (err) {
      if (alive.current) setError(err.message || 'Could not reach the backend.')
      return null
    }
  }, [])

  useEffect(() => {
    alive.current = true
    void refresh()
    const id = setInterval(() => {
      if (!document.hidden) void refresh()
    }, every)
    return () => {
      alive.current = false
      clearInterval(id)
    }
  }, [refresh, every])

  return { status, error, refresh }
}
