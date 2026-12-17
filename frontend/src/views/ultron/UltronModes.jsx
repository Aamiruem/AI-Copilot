// ULTRON's ten execution modes (how it works on a request), its ten agents with measured status, and "analyse an
// image" for Vision mode. Used by both the Core page and the Command deck.
import {
  AudioLines,
  BarChart3,
  Bot,
  Brain,
  Code2,
  Database,
  Eye,
  GraduationCap,
  ImageUp,
  Loader2,
  MonitorCog,
  Network,
  Search,
  ShieldCheck,
  Sparkles,
  SquareTerminal,
  Workflow,
} from 'lucide-react'
import { useCallback, useRef, useState } from 'react'
import { readImage } from '../../lib/chatTools'
import { toast } from '../../lib/toast'
import './modes.css'

const FOCUS_KEY = 'ultron.focus'

export const MODES = [
  {
    id: 'assistant',
    label: 'Assistant',
    Icon: Sparkles,
    hue: '#818cf8',
    hint: 'Everyday help. ULTRON picks the right way to work for you.',
    ask: ['Give me a status report', 'Help me plan my next work session'],
  },
  {
    id: 'developer',
    label: 'Developer',
    Icon: Code2,
    hue: '#22d3ee',
    hint: 'Architecture, full-stack and AI code, debugging, tests.',
    ask: ['Create an advanced RAG chatbot with FastAPI and React', 'Find and fix this code error: '],
    open: ['autopilot', 'Build a whole app in Autopilot'],
  },
  {
    id: 'research',
    label: 'Research',
    Icon: Search,
    hue: '#fbbf24',
    hint: 'Structured findings, with facts kept apart from assumptions.',
    ask: ['Compare the best vector databases for a small RAG app', 'Research the AI job market for freshers in India'],
  },
  {
    id: 'autonomous',
    label: 'Autonomous',
    Icon: Network,
    hue: '#f43f5e',
    hint: 'Hands your goal to the agent team. Sensitive steps wait for your approval.',
    ask: [
      'Summarize my active agent tasks',
      'Research current news about artificial intelligence and cite sources',
      'Plan a portfolio project and write its README',
    ],
    open: ['agent-control', 'Track agent tasks'],
  },
  {
    id: 'analytics',
    label: 'Analytics',
    Icon: BarChart3,
    hue: '#34d399',
    hint: 'SQL, Python, statistics and the right chart for your data.',
    ask: ['Write SQL for monthly revenue and growth by city', 'Which chart should I use to compare 5 products?'],
    open: ['workspace', 'Attach a data file in AI Chat'],
  },
  {
    id: 'voice',
    label: 'Voice',
    Icon: AudioLines,
    hue: '#e879f9',
    hint: 'Short spoken answers. Replies are read aloud.',
    ask: ['What should I do next?', 'Tell me something interesting about space'],
  },
  {
    id: 'vision',
    label: 'Vision',
    Icon: Eye,
    hue: '#38bdf8',
    hint: 'Add a screenshot, photo or diagram and ask about it.',
    ask: ['What error does this screenshot show and how do I fix it?', 'Explain this diagram step by step'],
  },
  {
    id: 'learning',
    label: 'Learning',
    Icon: GraduationCap,
    hue: '#a3e635',
    hint: 'A full lesson: definition, examples, code, mistakes, interview questions.',
    ask: ['Teach me machine learning from beginner to expert', 'Prepare me for a Python interview'],
  },
  {
    id: 'security',
    label: 'Security',
    Icon: ShieldCheck,
    hue: '#fb7185',
    hint: 'Defensive advice for systems you own.',
    ask: ['How do I secure my home Wi-Fi?', 'Review sign-in security for a FastAPI app'],
    open: ['cyber', 'Open Security command'],
  },
  {
    id: 'command',
    label: 'Command',
    Icon: SquareTerminal,
    hue: '#94a3b8',
    hint: 'Direct orders, one-line answers.',
    ask: ['Open GitHub', 'Volume 40 and status report'],
  },
]
export const modeOf = (id) => MODES.find((m) => m.id === id) || MODES[0]

/** The chosen mode, shared by Core and the Command deck and kept between visits. */
export function useFocus() {
  const [focus, set] = useState(() => modeOf(localStorage.getItem(FOCUS_KEY)).id)
  const setFocus = useCallback((id) => {
    const next = modeOf(id).id
    localStorage.setItem(FOCUS_KEY, next)
    set(next)
  }, [])
  return [focus, setFocus]
}

export function FocusBar({ focus, setFocus, go, disabled, onImage }) {
  const m = modeOf(focus)
  return (
    <div className="um-focus" style={{ '--h': m.hue }}>
      <div className="um-modes" role="radiogroup" aria-label="Execution mode">
        {MODES.map(({ id, label, Icon, hue, hint }) => (
          <button
            key={id}
            type="button"
            role="radio"
            aria-checked={focus === id}
            className={focus === id ? 'on' : ''}
            style={{ '--h': hue }}
            title={hint}
            disabled={disabled}
            onClick={() => setFocus(id)}
          >
            <Icon size={15} aria-hidden="true" /> {label}
          </button>
        ))}
      </div>
      <p className="um-hint">
        <span>{m.hint}</span>
        {m.open && (
          <button type="button" className="um-link" onClick={() => go(m.open[0])}>
            {m.open[1]}
          </button>
        )}
        {focus === 'vision' && <ImageAsk onImage={onImage} disabled={disabled} />}
      </p>
    </div>
  )
}

/** Pick an image: its text is read on this device and, when a vision model is connected, the question is answered. */
function ImageAsk({ onImage, disabled }) {
  const input = useRef(null)
  const [step, setStep] = useState('')
  const pick = async (e) => {
    const file = e.target.files?.[0]
    e.target.value = ''
    if (!file) return
    setStep('Opening the image…')
    try {
      await onImage((question) => readImage(file, file.name, setStep, { question }), file.name)
    } catch (err) {
      toast.err(err)
    } finally {
      setStep('')
    }
  }
  return (
    <>
      <input ref={input} type="file" accept="image/*" hidden onChange={pick} aria-label="Image to analyse" />
      <button
        type="button"
        className="um-link"
        disabled={disabled || Boolean(step)}
        onClick={() => input.current?.click()}
      >
        {step ? <Loader2 size={14} className="uc-refresh-spin" /> : <ImageUp size={14} />}
        {step || 'Analyse an image'}
      </button>
    </>
  )
}

/** readImage() output as an ULTRON result. Says so when only on-device text reading was possible. */
export function imageResult(question, name, out) {
  // a vision model reads the text too; the rougher on-device reading is the fallback
  const reply = out.description || (out.text.trim() && `**Text in the image**\n\n${out.text.trim()}`)
  return {
    q: question || `Analyse ${name}`,
    kind: 'vision',
    hud: 'SEARCH',
    status: reply ? 'ok' : 'failed',
    reply:
      reply ||
      'I could not find any text in this image, and no vision model answered. Connect one on the AI Models page.',
    note: out.description ? '' : out.note,
    image: out.preview,
  }
}

const AGENT_LOOK = {
  core: [Bot, '#818cf8'],
  research: [Search, '#fbbf24'],
  developer: [Code2, '#22d3ee'],
  data: [Database, '#34d399'],
  computer: [MonitorCog, '#60a5fa'],
  voice: [AudioLines, '#e879f9'],
  vision: [Eye, '#38bdf8'],
  automation: [Workflow, '#fb923c'],
  security: [ShieldCheck, '#fb7185'],
  memory: [Brain, '#c084fc'],
}

export function AgentEngine({ data, go }) {
  if (!data?.agents) return null
  return (
    <section className="um-agents" aria-label="Agent engine">
      <header>
        <h2>Agent engine</h2>
        <span>
          {data.ready} of {data.total} ready · coordinated by the Central Core
        </span>
      </header>
      <div className="um-agent-grid">
        {data.agents.map((a) => {
          const [Icon, hue] = AGENT_LOOK[a.id] || [Bot, '#818cf8']
          return (
            <button key={a.id} className={`um-agent s-${a.state}`} style={{ '--h': hue }} onClick={() => go(a.view)}>
              <span className="um-agent-top">
                <span className="um-agent-icon" aria-hidden="true">
                  <Icon size={18} />
                </span>
                <span className="um-state">{a.running ? `${a.running} running` : a.state}</span>
              </span>
              <b>{a.name}</b>
              <span>{a.duty}</span>
              <small>{a.detail}</small>
            </button>
          )
        })}
      </div>
    </section>
  )
}
