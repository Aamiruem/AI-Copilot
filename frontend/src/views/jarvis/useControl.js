// "Take control" and the emergency stop. Taking control silences JARVIS, makes it ignore commands and pauses the jobs
// that are still waiting; giving it back resumes exactly those jobs. The state survives a page reload.
import { useCallback, useRef, useState } from 'react'
import { api, can, currentUser } from '../../lib/api'
import { emergencyStop } from '../../lib/jarvisCommands'

const KEY = 'jarvis.held'
function saved() {
  try {
    const v = JSON.parse(localStorage.getItem(KEY) || 'null')
    return v && Array.isArray(v.ids) ? v : null
  } catch {
    return null
  }
}
function save(v) {
  try {
    if (v) localStorage.setItem(KEY, JSON.stringify(v))
    else localStorage.removeItem(KEY)
  } catch {
    /* storage unavailable */
  }
}
const each = (ids, action) =>
  Promise.all(
    ids.map((id) =>
      api(`/api/jobs/${id}/action`, { method: 'POST', json: { action } }).then(
        () => id,
        () => null, // it started, finished or was cancelled in the meantime
      ),
    ),
  ).then((done) => done.filter(Boolean))

export function useControl({ quiet }) {
  const [held, setHeld] = useState(saved)
  const heldRef = useRef(held)
  const set = useCallback((v) => {
    heldRef.current = v
    save(v)
    setHeld(v)
  }, [])
  const quietRef = useRef(quiet)
  quietRef.current = quiet

  const takeControl = useCallback(
    async (on) => {
      if (!on) {
        const ids = heldRef.current?.ids || []
        set(null)
        await each(ids, 'resume')
        return
      }
      if (heldRef.current) return
      quietRef.current()
      set({ ids: [], running: 0 }) // JARVIS is quiet from here, before the server answers
      const [waiting, running] = await Promise.all(
        ['queued', 'running'].map((s) => api(`/api/jobs?status=${s}`).catch(() => [])),
      )
      const ids = await each(
        (waiting || []).map((j) => j.id),
        'pause',
      )
      if (heldRef.current) set({ ids, running: (running || []).length })
      else await each(ids, 'resume') // control was given back while the jobs were being paused
    },
    [set],
  )
  /** Everything that works in the background, and publishing. Says exactly what was stopped. */
  const stopEverything = useCallback(async () => {
    quietRef.current()
    const all = can(currentUser(), 'system.control')
    const [jobs, publishing] = await Promise.allSettled([
      all
        ? api('/api/control/emergency-stop', { method: 'POST', json: { reason: 'Emergency stop from JARVIS' } })
        : Promise.reject(new Error('only an administrator can stop all background work')),
      emergencyStop(),
    ])
    if (jobs.status === 'rejected' && publishing.status === 'rejected')
      throw new Error(`The emergency stop failed: ${jobs.reason.message}`)
    if (jobs.status === 'rejected') return `Publishing is stopped, but background work is not: ${jobs.reason.message}.`
    if (publishing.status === 'rejected')
      return `Background work is stopped, but publishing could not be stopped: ${publishing.reason.message}.`
    return 'Emergency stop is on. Background work and publishing are stopped.'
  }, [])
  const resumeEverything = useCallback(async () => {
    await api('/api/control/resume', { method: 'POST' })
    return 'Background work can start again. Publishing stays off until you turn it on in Creator Studio.'
  }, [])
  return { held, heldRef, takeControl, stopEverything, resumeEverything }
}
