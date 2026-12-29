// The whole Skydive app (the skydive/ folder), run by Autopilot's always-on host on this PC and shown in a frame:
// Mission Control, PC & Automation, Social AI Studio, Neural RAG Memory and AI/ML Lab.
import { useEffect, useState } from 'react'

export const SKYDIVE_URL = 'http://127.0.0.1:8010/'
const onThisPc = () => ['127.0.0.1', 'localhost'].includes(window.location.hostname)

export function SkydiveOS() {
  const [state, setState] = useState(onThisPc() ? 'checking' : 'online') // online | checking | waiting | ready
  useEffect(() => {
    if (state === 'online' || state === 'ready') return undefined
    let alive = true
    const check = () =>
      fetch(SKYDIVE_URL, { mode: 'no-cors', cache: 'no-store' })
        .then(() => alive && setState('ready'))
        .catch(() => alive && setState('waiting'))
    void check()
    const id = setInterval(check, 4000)
    return () => {
      alive = false
      clearInterval(id)
    }
  }, [state])

  if (state === 'ready')
    return <iframe className="sd-os" src={SKYDIVE_URL} title="Skydive OS" allow="microphone; clipboard-write" />
  return (
    <section className="sd-panel" role="status">
      {state === 'online' && (
        <p>Skydive OS controls your own PC, so it opens only in the Autopilot app on that PC, not on this website.</p>
      )}
      {state === 'checking' && <p className="sd-muted">Opening Skydive…</p>}
      {state === 'waiting' && (
        <>
          <p>Skydive is not running yet. This page opens it as soon as it answers.</p>
          <p className="sd-muted">
            Autopilot starts it by itself; after an update that can take a minute or two. To start it by hand, run
            start-skydive.ps1 in the project’s skydive folder.
          </p>
        </>
      )}
    </section>
  )
}
