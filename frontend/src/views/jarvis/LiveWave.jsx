// Live voice waveform for the JARVIS Voice HUD. While you talk it draws your real microphone signal (Web Audio,
// opened only while listening and closed right after); while JARVIS talks it draws the reply's audio. Telemetry
// shows what is really happening: stream state, live transcription and measured reply times.
import { useEffect, useRef, useState } from 'react'

/** Average and last reply time (ms) from this session's exchanges; nothing measured -> nulls. */
export function replyStats(transcript = []) {
  const ms = transcript.map((x) => x.ms).filter((v) => Number.isFinite(v) && v >= 0)
  if (!ms.length) return { last: null, avg: null, count: 0 }
  return { last: ms[ms.length - 1], avg: Math.round(ms.reduce((s, v) => s + v, 0) / ms.length), count: ms.length }
}

const fmt = (ms) => (ms == null ? '—' : ms >= 1000 ? `${(ms / 1000).toFixed(1)} s` : `${ms} ms`)

/** The microphone's own signal, opened only while `listening`: { micRef: { an }, mic: off|connecting|live|blocked }. */
export function useMicSignal(listening) {
  const micRef = useRef(null) // { stream, ctx, an }
  const [mic, setMic] = useState('off') // off | connecting | live | blocked
  // open the microphone only while listening
  useEffect(() => {
    if (!listening) return undefined
    let cancelled = false
    const AC = window.AudioContext || window.webkitAudioContext
    if (!navigator.mediaDevices?.getUserMedia || !AC) return undefined
    setMic('connecting')
    navigator.mediaDevices
      .getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true } })
      .then((stream) => {
        if (cancelled) return stream.getTracks().forEach((t) => t.stop())
        const ctx = new AC()
        const an = ctx.createAnalyser()
        an.fftSize = 2048
        ctx.createMediaStreamSource(stream).connect(an)
        micRef.current = { stream, ctx, an }
        setMic('live')
      })
      .catch(() => !cancelled && setMic('blocked'))
    return () => {
      cancelled = true
      const m = micRef.current
      micRef.current = null
      m?.stream.getTracks().forEach((t) => t.stop())
      m?.ctx.close?.()
      setMic('off')
    }
  }, [listening])
  return { micRef, mic }
}

export function LiveWave({ jv, listening, interim, transcript }) {
  const canvasRef = useRef(null)
  const { micRef, mic } = useMicSignal(listening)
  const speakingRef = useRef(false)
  speakingRef.current = jv.speaking

  useEffect(() => {
    const canvas = canvasRef.current
    const g = canvas?.getContext?.('2d')
    if (!g) return undefined
    let raf = 0
    const time = new Uint8Array(1024)
    const draw = () => {
      const w = (canvas.width = canvas.clientWidth * (window.devicePixelRatio || 1))
      const h = (canvas.height = canvas.clientHeight * (window.devicePixelRatio || 1))
      g.clearRect(0, 0, w, h)
      const an = micRef.current?.an || (speakingRef.current ? jv.analyser?.() : null)
      let data = null
      if (an) {
        an.getByteTimeDomainData(time)
        data = time
      }
      const line = (color, gain, phase, width) => {
        g.beginPath()
        for (let x = 0; x <= w; x += 2) {
          const i = Math.floor((x / w) * (time.length - 1))
          const v = data ? (data[(i + phase) % data.length] - 128) / 128 : 0
          const env = Math.sin((x / w) * Math.PI) // taper the ends like a hologram ribbon
          const y = h / 2 + v * gain * env * h * 0.45
          if (x === 0) g.moveTo(x, y)
          else g.lineTo(x, y)
        }
        g.strokeStyle = color
        g.lineWidth = width
        g.shadowColor = color
        g.shadowBlur = 12
        g.stroke()
      }
      line('rgba(255, 92, 200, 0.85)', 2.4, 140, 1.5)
      line('rgba(63, 224, 240, 0.95)', 3, 0, 2)
      raf = requestAnimationFrame(draw)
    }
    raf = requestAnimationFrame(draw)
    return () => cancelAnimationFrame(raf)
  }, [jv, micRef])

  const st = replyStats(transcript)
  const replyAudio = jv.speaking && Boolean(jv.analyser?.())
  const source =
    mic === 'live' ? 'microphone' : replyAudio ? 'reply audio' : jv.speaking ? 'browser voice (no signal)' : 'idle'
  return (
    <section className="vi-wave" aria-label="Live voice waveform">
      <header>
        <b>
          Voice assistant:{' '}
          <span className={listening || jv.speaking ? 'on' : ''}>
            {listening ? 'LISTENING' : jv.speaking ? 'SPEAKING' : 'STANDBY'}
          </span>
        </b>
        <small>signal: {source}</small>
      </header>
      <canvas ref={canvasRef} className="vi-wave-canvas" aria-hidden />
      <dl className="vi-telemetry">
        <div>
          <dt>Mic stream</dt>
          <dd className={mic}>
            {mic === 'live' ? 'CONNECTED' : mic === 'blocked' ? 'BLOCKED' : mic === 'connecting' ? '…' : 'OFF'}
          </dd>
        </div>
        <div>
          <dt>Last reply</dt>
          <dd>{fmt(st.last)}</dd>
        </div>
        <div>
          <dt>Avg reply</dt>
          <dd>{fmt(st.avg)}</dd>
        </div>
        <div>
          <dt>Exchanges</dt>
          <dd>{st.count}</dd>
        </div>
      </dl>
      <p className="vi-interim" aria-live="polite">
        {listening ? (interim ? `Transcribing… ${interim}` : 'Transcribing… (speak now)') : ' '}
      </p>
    </section>
  )
}
