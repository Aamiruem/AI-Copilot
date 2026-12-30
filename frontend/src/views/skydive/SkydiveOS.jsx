// The parts of SkyDive that work directly on this PC (the skydive/ folder, run by Autopilot's always-on host): Mission
// Control, PC tools, Social studio, Memory and AI lab. The SkyDive page chooses the section, and the frame has no menu
// of its own and is as tall as its content, so it reads as one page. It loads once; changing section is instant.
import { useEffect, useRef, useState } from 'react'
import { useConfirm } from '../../components/chat/ChatModal'
import { openClient } from '../ultron/ultronTalk'
import { listenToSkydive, skydiveCalls } from './skydiveBridge'

export const SKYDIVE_URL = 'http://127.0.0.1:8010/'
export const onThisPc = () => ['127.0.0.1', 'localhost'].includes(window.location.hostname)

export function SkydiveOS({ go, section = 'overview', onSection }) {
  const frame = useRef(null)
  const [dialog, confirm] = useConfirm()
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

  const [height, setHeight] = useState(640)
  const first = useRef(section) // the address stays the same, or the frame would load again for every section
  const wanted = useRef({})
  wanted.current = { section, onSection }
  const show = () =>
    frame.current?.contentWindow?.postMessage({ skydive: 1, show: wanted.current.section }, new URL(SKYDIVE_URL).origin)
  useEffect(show, [section])
  useEffect(() => {
    const onMessage = (e) => {
      if (e.origin !== new URL(SKYDIVE_URL).origin || !frame.current || e.source !== frame.current.contentWindow) return
      const { skydive, height: h, tab } = e.data || {}
      if (skydive !== 1) return
      if (Number.isFinite(h) && h > 0) setHeight(Math.min(20000, Math.ceil(h)))
      if (typeof tab === 'string') wanted.current.onSection?.(tab)
    }
    window.addEventListener('message', onMessage)
    return () => window.removeEventListener('message', onMessage)
  }, [])

  // Skydive's real posting and AI answers go through this signed-in page (see skydiveBridge.js)
  const latest = useRef({})
  latest.current = { confirm, go }
  useEffect(
    () =>
      listenToSkydive({
        frame: () => frame.current?.contentWindow,
        origin: new URL(SKYDIVE_URL).origin,
        calls: skydiveCalls({
          confirm: (q) => latest.current.confirm(q),
          go: (view) => latest.current.go?.(view),
          onAnswer: (r) => r.client?.length && openClient(r.client, latest.current.go),
        }),
      }),
    [],
  )

  if (state === 'ready')
    return (
      <>
        <iframe
          ref={frame}
          className="sd-os"
          src={`${SKYDIVE_URL}?embed=${first.current}`}
          style={{ height }}
          onLoad={show}
          title="SkyDive on this PC"
          allow="microphone; clipboard-write"
          referrerPolicy="origin"
        />
        {dialog}
      </>
    )
  return (
    <section className="sd-panel" role="status">
      {state === 'online' && (
        <p>This part works directly on your own PC, so it opens only in the Autopilot app on that PC.</p>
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
