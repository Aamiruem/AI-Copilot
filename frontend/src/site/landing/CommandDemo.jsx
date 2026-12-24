// The live command console on the public homepage. Typing (or speaking) a request shows how Autopilot would split
// it into steps and which agent takes each one, then plays the run. It is a demo: nothing on this page touches a
// computer or an account. "Run it in Autopilot" hands the same words to the real app.
import { ArrowRight, Bot, CheckCircle2, Loader2, Mic, MicOff, Send, Sparkles } from 'lucide-react'
import { forwardRef, useEffect, useImperativeHandle, useRef, useState } from 'react'
import { chatHandoff } from '../../lib/chatHandoff'
import { navigate } from '../../lib/router'
import { SUGGESTED } from './landingData'

const AGENTS = [
  [/file|folder|download|organi[sz]e my (computer|pc)/i, 'Files agent'],
  [/schedule|calendar|meeting|agenda|day\b|plan my/i, 'Planner agent'],
  [/e-?mail|inbox|mail|message|whatsapp/i, 'Mail agent'],
  [/research|find out|look up|compare|topic/i, 'Research agent'],
  [/code|website|app\b|build|debug|deploy/i, 'Developer agent'],
  [/spreadsheet|data|analy[sz]e|chart|numbers/i, 'Data agent'],
  [/report|document|presentation|summar|write|draft/i, 'Writer agent'],
  [/workflow|automate|every (day|week|morning)|schedule a/i, 'Automation agent'],
]

/** "Do A, B and C" -> the steps Autopilot would run, each with the agent that would take it. */
export function planCommand(text) {
  const clean = String(text || '')
    .replace(/\s+/g, ' ')
    .trim()
    .replace(/[.!?]+$/, '')
  if (!clean) return []
  const parts = clean
    .split(/\s*(?:,|;|\bthen\b|\band then\b|\band also\b|\bafter that\b)\s*|\s+and\s+(?=[a-z]+\b)/i)
    .map((p) => p.replace(/^(and|also)\s+/i, '').trim())
    .filter((p) => p.length > 2)
    .slice(0, 6)
  return (parts.length ? parts : [clean]).map((p) => ({
    text: p.charAt(0).toUpperCase() + p.slice(1),
    agent: (AGENTS.find(([re]) => re.test(p)) || [null, 'Assistant agent'])[1],
  }))
}

const SpeechRecognition = typeof window !== 'undefined' && (window.SpeechRecognition || window.webkitSpeechRecognition)

export const CommandDemo = forwardRef(function CommandDemo({ user }, ref) {
  const [text, setText] = useState('')
  const [steps, setSteps] = useState([])
  const [done, setDone] = useState(-1) // index of the last finished step
  const [running, setRunning] = useState(false)
  const [listening, setListening] = useState(false)
  const timers = useRef([])
  const recog = useRef(null)
  const input = useRef(null)
  const lastRun = useRef('')

  const clear = () => {
    timers.current.forEach(clearTimeout)
    timers.current = []
  }
  useEffect(
    () => () => {
      clear()
      recog.current?.abort?.()
    },
    [],
  )

  function run(value = text) {
    const plan = planCommand(value)
    if (!plan.length) return input.current?.focus()
    clear()
    lastRun.current = value
    setText(value)
    setSteps(plan)
    setDone(-1)
    setRunning(true)
    plan.forEach((_, i) => {
      timers.current.push(
        setTimeout(
          () => {
            setDone(i)
            if (i === plan.length - 1) setRunning(false)
          },
          700 + i * 900,
        ),
      )
    })
  }
  useImperativeHandle(ref, () => ({ run }))

  function listen() {
    if (!SpeechRecognition) return
    if (listening) return recog.current?.stop()
    const r = new SpeechRecognition()
    r.lang = navigator.language || 'en-IN'
    r.interimResults = true
    r.onresult = (e) => setText([...e.results].map((x) => x[0].transcript).join(' '))
    r.onend = () => setListening(false)
    r.onerror = () => setListening(false)
    recog.current = r
    setListening(true)
    r.start()
  }

  function openInApp() {
    const words = lastRun.current || text
    if (user) {
      chatHandoff.put({ text: words, send: false })
      navigate('/app/workspace')
    } else navigate('/register')
  }

  const finished = steps.length > 0 && done === steps.length - 1
  return (
    <div className="lp-console" aria-label="Try a command">
      <form
        className="lp-cmd"
        onSubmit={(e) => {
          e.preventDefault()
          run()
        }}
      >
        <Sparkles size={18} className="lp-cmd-spark" aria-hidden="true" />
        <input
          ref={input}
          value={text}
          onChange={(e) => setText(e.target.value)}
          placeholder="Tell Autopilot what to do…"
          aria-label="Command"
          maxLength={300}
        />
        {listening && (
          <span className="lp-wave sm" aria-hidden="true">
            {Array.from({ length: 5 }, (_, i) => (
              <i key={i} />
            ))}
          </span>
        )}
        <button
          type="button"
          className={`lp-icon-btn${listening ? ' on' : ''}`}
          onClick={listen}
          disabled={!SpeechRecognition}
          aria-label={listening ? 'Stop listening' : 'Speak the command'}
          title={SpeechRecognition ? 'Speak the command' : 'Voice input needs Chrome or Edge'}
        >
          {listening ? <MicOff size={18} /> : <Mic size={18} />}
        </button>
        <button type="submit" className="lp-send" disabled={!text.trim() || running} aria-label="Run">
          {running ? <Loader2 size={18} className="lp-spin" /> : <Send size={18} />}
        </button>
      </form>

      <div className="lp-suggest" role="list" aria-label="Suggested commands">
        {SUGGESTED.map((s) => (
          <button key={s} role="listitem" type="button" onClick={() => run(s)} disabled={running}>
            {s}
          </button>
        ))}
      </div>

      <div className="lp-result" aria-live="polite">
        {steps.length === 0 ? (
          <p className="lp-result-empty">
            <Bot size={18} aria-hidden="true" /> Pick a suggestion or type your own request to see the plan.
          </p>
        ) : (
          <>
            <div className="lp-result-head">
              <b>{finished ? 'Plan complete' : 'Running the plan'}</b>
              <span>
                {Math.max(0, done + 1)} of {steps.length} steps
              </span>
            </div>
            <div className="lp-progress" aria-hidden="true">
              <i style={{ width: `${((done + 1) / steps.length) * 100}%` }} />
            </div>
            <ol className="lp-steps">
              {steps.map((s, i) => {
                const state = i <= done ? 'done' : i === done + 1 && running ? 'run' : 'wait'
                return (
                  <li key={i} className={state}>
                    {state === 'done' ? (
                      <CheckCircle2 size={17} aria-hidden="true" />
                    ) : state === 'run' ? (
                      <Loader2 size={17} className="lp-spin" aria-hidden="true" />
                    ) : (
                      <span className="lp-dot" aria-hidden="true" />
                    )}
                    <span>{s.text}</span>
                    <em>{s.agent}</em>
                  </li>
                )
              })}
            </ol>
            <div className="lp-result-foot">
              <small>Demo run: nothing was changed. Sign in to run it on your own accounts and PC.</small>
              {finished && (
                <button type="button" className="lp-btn primary sm" onClick={openInApp}>
                  Run it in Autopilot <ArrowRight size={15} aria-hidden="true" />
                </button>
              )}
            </div>
          </>
        )}
      </div>
    </div>
  )
})
