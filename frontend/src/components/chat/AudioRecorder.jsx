import { Mic, Square, X } from 'lucide-react'
import { useEffect, useRef, useState } from 'react'
import { clock } from '../../lib/media'
import { getChatSettings } from '../../lib/chatSettings'

/** Record a voice note / meeting with the microphone (browser permission prompt), then attach it for transcription. */
export function AudioRecorder({ open, onClose, onRecorded }) {
  const [state, setState] = useState('idle') // idle | recording | error
  const [error, setError] = useState('')
  const [seconds, setSeconds] = useState(0)
  const [level, setLevel] = useState(0)
  const rec = useRef(null)
  const stream = useRef(null)
  const chunks = useRef([])
  const timer = useRef(null)
  const raf = useRef(0)

  const cleanup = () => {
    clearInterval(timer.current)
    cancelAnimationFrame(raf.current)
    stream.current?.getTracks().forEach((t) => t.stop())
    stream.current = null
  }
  useEffect(() => {
    if (!open) return undefined
    setState('idle')
    setSeconds(0)
    setError('')
    return () => {
      if (rec.current?.state === 'recording') {
        rec.current.onstop = null
        rec.current.stop()
      }
      cleanup()
    }
  }, [open])
  if (!open) return null

  async function start() {
    setError('')
    try {
      const micId = getChatSettings().micId
      stream.current = await navigator.mediaDevices.getUserMedia({ audio: micId ? { deviceId: micId } : true })
    } catch (e) {
      setState('error')
      setError(
        e.name === 'NotAllowedError'
          ? 'Microphone permission was blocked. Allow it in the browser’s site settings and try again.'
          : 'No microphone was found.',
      )
      return
    }
    const type = ['audio/webm;codecs=opus', 'audio/mp4', 'audio/ogg'].find((t) =>
      window.MediaRecorder?.isTypeSupported?.(t),
    )
    const r = new MediaRecorder(stream.current, type ? { mimeType: type } : undefined)
    chunks.current = []
    r.ondataavailable = (e) => e.data.size && chunks.current.push(e.data)
    r.onstop = () => {
      const mime = r.mimeType || 'audio/webm'
      const ext = mime.includes('mp4') ? 'm4a' : mime.includes('ogg') ? 'ogg' : 'webm'
      const stamp = new Date().toISOString().slice(0, 16).replace(/[:T]/g, '-')
      const file = new File(chunks.current, `recording-${stamp}.${ext}`, { type: mime })
      cleanup()
      onRecorded(file)
      onClose()
    }
    r.start(1000)
    rec.current = r
    setState('recording')
    const began = Date.now()
    timer.current = setInterval(() => setSeconds((Date.now() - began) / 1000), 250)
    try {
      const AC = window.AudioContext || window.webkitAudioContext
      const ctx = new AC()
      const an = ctx.createAnalyser()
      ctx.createMediaStreamSource(stream.current).connect(an)
      const buf = new Uint8Array(an.fftSize)
      const tick = () => {
        an.getByteTimeDomainData(buf)
        let peak = 0
        for (const v of buf) peak = Math.max(peak, Math.abs(v - 128))
        setLevel(peak / 128)
        if (stream.current) raf.current = requestAnimationFrame(tick)
        else void ctx.close()
      }
      tick()
    } catch {
      /* the level meter is optional */
    }
  }

  return (
    <div className="cam-modal" role="dialog" aria-modal="true" aria-label="Record audio">
      <div className="cam-card rec-card">
        <div className="cam-head">
          <b>
            <Mic size={18} /> Record audio
          </b>
          {state === 'recording' && (
            <span className="cam-live">
              <i /> Microphone on
            </span>
          )}
          <button className="icon-btn" aria-label="Close recorder" onClick={onClose}>
            <X size={18} />
          </button>
        </div>
        <div className="rec-body">
          <div className="rec-meter" style={{ '--lvl': state === 'recording' ? level : 0 }}>
            <Mic size={34} />
          </div>
          <div className="rec-time">{clock(seconds)}</div>
          <p className="muted small">
            {state === 'recording'
              ? 'Recording… press Stop to transcribe it on your device and attach it.'
              : 'Record a voice note, a lecture or a meeting. The sound stays on your device; only the transcript is sent.'}
          </p>
          {error && <div className="alert">{error}</div>}
        </div>
        <div className="cam-actions">
          {state === 'recording' ? (
            <button className="btn danger" onClick={() => rec.current?.stop()}>
              <Square size={14} /> Stop and attach
            </button>
          ) : (
            <button className="btn primary" onClick={() => void start()} disabled={!window.MediaRecorder}>
              <Mic size={15} /> {window.MediaRecorder ? 'Start recording' : 'Recording not supported here'}
            </button>
          )}
        </div>
      </div>
    </div>
  )
}
