// What the JARVIS Console shows: on the left JARVIS itself (what it hears, sees and says), on the right the
// conversation with the message box always in view. All the thinking is in Jarvis.jsx (Console); this only draws.
import {
  Camera,
  CameraOff,
  Check,
  ChevronDown,
  Copy,
  Ear,
  EarOff,
  ExternalLink,
  Hand,
  Loader2,
  Mic,
  MicOff,
  Moon,
  OctagonX,
  Send,
  Settings2,
  Smile,
  ThumbsDown,
  ThumbsUp,
  Undo2,
  Volume2,
  VolumeX,
  X,
} from 'lucide-react'
import { useEffect, useRef, useState } from 'react'
import { JARVIS_GROUPS } from '../../lib/jarvisCommands'
import { wakeLabel } from '../../lib/useVoiceCommand'
import { BrainTrace } from './BrainTrace'
import { EyesCanvas } from './Eyes'
import { TaskList } from './TaskList'
import { nextIdeas } from './understand'
import './console.css'

export const seconds = (ms) => (ms < 1000 ? `${(ms / 1000).toFixed(2)} s` : `${(ms / 1000).toFixed(1)} s`)

/** What the camera sees in a few words: "1 person · 2 objects · looks happy". */
export function sight(ui) {
  const n = ui.people || 0
  const things = (ui.objects || []).filter((o) => o.label !== 'person').length
  const look = ui.faces?.[0]?.expression
  return [
    n ? `${n} ${n === 1 ? 'person' : 'people'}` : '',
    things ? `${things} object${things === 1 ? '' : 's'}` : '',
    look ? `you look ${look}` : '',
    ui.lastGesture ? ui.lastGesture.gesture.replace(/_/g, ' ') : '',
  ]
    .filter(Boolean)
    .join(' · ')
}

function Sense({ on, icon: Icon, name, text, onClick, children }) {
  return (
    <div className={`jc-sense ${on ? 'on' : ''}`}>
      <button type="button" aria-pressed={on} aria-label={`${name}: ${on ? 'on' : 'off'}`} onClick={onClick}>
        <span className="ic" aria-hidden="true">
          <Icon size={18} />
        </span>
        <span className="t">
          <b>{name}</b>
          <small>{text}</small>
        </span>
        <span className="sw" aria-hidden="true" />
      </button>
      {children}
    </div>
  )
}

/** The left side: the core, the words being heard, questions, and the three senses with their switches. */
export function Presence({
  core,
  state,
  stateText,
  voice,
  waitingFor,
  ignored,
  onDoIt,
  onLeaveIt,
  pending,
  onYes,
  onNo,
  timers,
  notice,
  handsFree,
  setHandsFree,
  wakeNeeded,
  setWakeNeeded,
  wakeWord,
  clap,
  eyes,
  vision,
  updateVision,
  openEyes,
  prefs,
  updatePrefs,
  jv,
}) {
  const seeing = eyes.ui.status === 'live'
  const starting = eyes.ui.status === 'starting' || eyes.ui.status === 'loading'
  const hears = handsFree && !voice.blocked && voice.sttSupported
  return (
    <aside className="jc-side" aria-label="JARVIS now">
      <div className="jc-core">
        {core}
        <div className={`jc-state ${state}`} role="status">
          <i /> {stateText}
        </div>
      </div>
      {(voice.interim || waitingFor) && (
        <p className="jc-hear" aria-live="polite">
          {voice.interim || (
            <>
              {waitingFor} <em>… go on</em>
            </>
          )}
        </p>
      )}
      {pending && (
        <div className="jc-ask" role="alertdialog" aria-label="JARVIS asks">
          <p>{pending.label}</p>
          <button type="button" className="yes" onClick={onYes}>
            <Check size={15} aria-hidden="true" /> Yes
          </button>
          <button type="button" onClick={onNo}>
            <X size={15} aria-hidden="true" /> No
          </button>
        </div>
      )}
      {ignored && !pending && (
        <div className="jc-ask soft">
          <p>I heard “{ignored}”. Was that for me?</p>
          <button type="button" className="yes" onClick={onDoIt}>
            Do it
          </button>
          <button type="button" onClick={onLeaveIt} aria-label="Leave it">
            <X size={15} aria-hidden="true" />
          </button>
        </div>
      )}
      {timers}
      {[voice.error, clap.error, jv.notice, notice].filter(Boolean).map((t) => (
        <p key={t} className="jc-note">
          {t}
        </p>
      ))}

      <Sense
        on={hears}
        icon={hears ? Ear : EarOff}
        name="Hear"
        text={
          !voice.sttSupported
            ? 'Needs Chrome or Edge'
            : voice.blocked
              ? 'Microphone blocked. Press to try again'
              : !handsFree
                ? 'Microphone off'
                : wakeNeeded
                  ? `Asleep. Say “${wakeLabel(wakeWord)}”`
                  : 'Just speak, no button needed'
        }
        onClick={() => (voice.blocked ? voice.listenOnce() : setHandsFree((h) => !h))}
      >
        {voice.sttSupported && (
          <div className="jc-row">
            <button
              type="button"
              className={voice.pushing ? 'on' : ''}
              onClick={() => (voice.pushing ? voice.stopListening() : voice.listenOnce())}
            >
              {voice.pushing ? <MicOff size={14} /> : <Mic size={14} />} {voice.pushing ? 'Done' : 'Push to talk'}
            </button>
            <button
              type="button"
              className={wakeNeeded ? 'on' : ''}
              aria-pressed={wakeNeeded}
              onClick={() => setWakeNeeded(!wakeNeeded)}
              title="Asleep, JARVIS acts only on sentences that start with its name"
            >
              <Moon size={14} /> {wakeNeeded ? 'Asleep' : 'Sleep'}
            </button>
            <button
              type="button"
              className={clap.on ? 'on' : ''}
              aria-pressed={clap.on}
              onClick={clap.toggle}
              title="Clap twice to start listening. The sound stays on this device."
            >
              <Hand size={14} /> Clap
            </button>
          </div>
        )}
      </Sense>

      <Sense
        on={seeing}
        icon={seeing ? Camera : CameraOff}
        name="See"
        text={
          seeing
            ? sight(eyes.ui) || 'Camera on'
            : starting
              ? 'Opening the camera…'
              : eyes.ui.error || 'Ask “what do you see?”'
        }
        onClick={() => (seeing || starting ? eyes.stop() : void eyes.start({ kind: 'camera' }))}
      >
        {seeing && (
          <>
            <button type="button" className="jc-eyes" onClick={openEyes} aria-label="Open JARVIS Eyes">
              <EyesCanvas eyes={eyes} height={150} />
            </button>
            {!vision?.detect_face && (
              <div className="jc-row">
                <button type="button" onClick={() => updateVision({ detect_face: true })}>
                  <Smile size={14} /> Read my expression
                </button>
              </div>
            )}
          </>
        )}
      </Sense>

      <Sense
        on={!prefs.muted}
        icon={prefs.muted ? VolumeX : Volume2}
        name="Speak"
        text={prefs.muted ? 'Answers are shown, not spoken' : 'Answers out loud'}
        onClick={() => {
          if (!prefs.muted) jv.stop()
          updatePrefs({ muted: !prefs.muted })
        }}
      >
        {!prefs.muted && (
          <label className="jc-vol">
            <input
              type="range"
              min="0"
              max="100"
              value={prefs.volume}
              onChange={(e) => updatePrefs({ volume: Number(e.target.value) })}
              aria-label="JARVIS volume"
            />
            <span>{prefs.volume}%</span>
          </label>
        )}
      </Sense>
    </aside>
  )
}

/** One message with what came with it. How it was answered stays behind "Details". */
function Message({ m, onRate, onUndo, onSay }) {
  const [open, setOpen] = useState(false)
  const [copied, setCopied] = useState(false)
  if (m.role === 'user') return <div className="jc-msg user">{m.text}</div>
  const t = m.trace
  const links = [...(m.blocked || []).map((url) => ({ url, label: `Open ${url}` }))]
  for (const a of m.actions || []) if (a.type === 'link') links.push(a)
  const ms = m.ms ?? m.local ?? t?.latency_ms
  const copy = () =>
    navigator.clipboard?.writeText(m.text).then(
      () => {
        setCopied(true)
        setTimeout(() => setCopied(false), 1500)
      },
      () => {},
    )
  return (
    <div className={`jc-msg bot ${m.failed ? 'failed' : ''}`}>
      <p>{m.text}</p>
      {m.tasks && <TaskList tasks={m.tasks} />}
      {m.files?.length > 0 && (
        <ul className="jc-files">
          {m.files.map((f, k) => (
            <li key={k}>
              <span>{f.name}</span>
              <small>{f.meta}</small>
            </li>
          ))}
        </ul>
      )}
      {links.map((a) => (
        <a key={a.url} className="jc-link" href={a.url} target="_blank" rel="noreferrer">
          <ExternalLink size={13} aria-hidden="true" /> {a.label}
        </a>
      ))}
      {m.sources?.length > 0 && (
        <ol className="jc-src">
          {m.sources.slice(0, 5).map((s, k) => (
            <li key={k}>
              {s.url ? (
                <a href={s.url} target="_blank" rel="noreferrer">
                  {s.title}
                </a>
              ) : (
                s.title
              )}
            </li>
          ))}
        </ol>
      )}
      {m.undo && (
        <button type="button" className="jc-undo" onClick={() => onUndo(m.undo)}>
          <Undo2 size={14} aria-hidden="true" /> Undo
        </button>
      )}
      {!m.streaming && (
        <div className="jc-foot">
          {ms != null && <span>{seconds(ms)}</span>}
          <button type="button" onClick={() => onSay(m.text)} aria-label="Say it out loud" title="Say it out loud">
            <Volume2 size={14} />
          </button>
          <button type="button" onClick={copy} aria-label="Copy the answer" title="Copy">
            {copied ? <Check size={14} /> : <Copy size={14} />}
          </button>
          {t && (
            <>
              <button
                type="button"
                className={t.feedback === 1 ? 'on' : ''}
                onClick={() => onRate(1)}
                aria-label="Good answer"
              >
                <ThumbsUp size={14} />
              </button>
              <button
                type="button"
                className={t.feedback === -1 ? 'on bad' : ''}
                onClick={() => onRate(-1)}
                aria-label="Bad answer"
              >
                <ThumbsDown size={14} />
              </button>
              <button type="button" className="more" onClick={() => setOpen(!open)} aria-expanded={open}>
                Details <ChevronDown size={13} aria-hidden="true" />
              </button>
            </>
          )}
        </div>
      )}
      {open && t && (
        <div className="jc-detail">
          <p>
            {[
              t.engine === 'builtin' ? 'Instant skill, no AI needed' : `${t.model || t.engine}`,
              t.prompt_tokens + t.completion_tokens > 0 && `${t.prompt_tokens + t.completion_tokens} tokens`,
              t.engine === 'cloud' && t.cost_known !== false && `$${t.cost_usd.toFixed(5)}`,
              t.engine === 'local' && 'on this device, free',
              m.skills?.length > 0 && `skill: ${m.skills.join(', ')}`,
              t.engine !== 'builtin' && t.routed_by,
            ]
              .filter(Boolean)
              .join(' · ')}
          </p>
          <BrainTrace brain={m.brain} open />
        </div>
      )}
    </div>
  )
}

/** The right side: the conversation, things to say, and the message box. */
export function Talk({
  msgs,
  busy,
  queued,
  speaking,
  text,
  setText,
  inputRef,
  send,
  press,
  onStop,
  onClear,
  onRate,
  onUndo,
  onSay,
  greeting,
  muted,
  openVoice,
  hearing,
}) {
  const [group, setGroup] = useState('')
  const box = useRef(null)
  const last = msgs.at(-1)
  // follow the answer while it is written, unless you scrolled up to read something
  const size = last?.text?.length || 0
  useEffect(() => {
    const el = box.current
    if (!el) return
    if (last?.role === 'user' || el.scrollHeight - el.scrollTop - el.clientHeight < 220)
      el.scrollTo?.({ top: el.scrollHeight })
  }, [msgs.length, size, last?.role])
  const asked = msgs.findLast?.((m) => m.role === 'user')
  const said = msgs.findLast?.((m) => m.role === 'bot')
  const items = group
    ? JARVIS_GROUPS.find((g) => g.title === group).items
    : nextIdeas(asked && { q: asked.text, r: { reply: said?.text } }).map((q) => ({ label: q, send: q }))
  return (
    <section className="jc-main">
      <header>
        <h2>Conversation</h2>
        {queued > 0 && <span className="jc-queue">{queued} waiting</span>}
        {msgs.length > 0 && (
          <button type="button" className="jc-quiet" onClick={onClear}>
            Clear
          </button>
        )}
        <button type="button" className="jc-quiet icon" onClick={openVoice} aria-label="Voice settings">
          <Settings2 size={17} />
        </button>
      </header>
      <div className="jc-chat" ref={box} aria-live="polite">
        {msgs.length === 0 && (
          <div className="jc-empty">
            <h3>{greeting?.text || 'How can I help?'}</h3>
            <p>
              Speak in English or Hindi, or type below. I can open apps and sites, look things up, and see with the
              camera.
            </p>
            {greeting?.waitingForSound && !muted && (
              <p className="jc-note">The browser keeps a new page silent. Click anywhere to hear me.</p>
            )}
          </div>
        )}
        {msgs.map((m, i) => (
          <Message key={i} m={m} onRate={(v) => onRate(i, v)} onUndo={onUndo} onSay={onSay} />
        ))}
        {busy && !last?.streaming && (
          <div className="jc-wait" role="status" aria-label="Working on it">
            <i />
            <i />
            <i />
          </div>
        )}
      </div>
      <footer>
        <div className="jc-tabs" role="group" aria-label="Kinds of commands">
          {['', ...JARVIS_GROUPS.map((g) => g.title)].map((g) => (
            <button key={g} type="button" aria-pressed={group === g} onClick={() => setGroup(g)}>
              {g || 'Suggested'}
            </button>
          ))}
        </div>
        <div className="jc-items" role="group" aria-label={group || 'Suggested'}>
          {items.map((item) => {
            const Icon = item.icon
            return (
              <button key={item.label} type="button" onClick={() => press(item)}>
                {Icon && <Icon size={15} aria-hidden="true" />} {item.label}
              </button>
            )
          })}
        </div>
        <form
          onSubmit={(e) => {
            e.preventDefault()
            void send()
          }}
        >
          <input
            ref={inputRef}
            value={text}
            onChange={(e) => setText(e.target.value)}
            placeholder={hearing || 'Ask JARVIS anything…'}
            aria-label="Message JARVIS"
          />
          {(busy || speaking) && (
            <button type="button" className="stop" onClick={onStop} aria-label="Stop the answer" title="Stop">
              <OctagonX size={18} />
            </button>
          )}
          <button type="submit" disabled={!text.trim()} aria-label="Send">
            {busy && !text.trim() ? <Loader2 size={18} className="spin" /> : <Send size={18} />}
          </button>
        </form>
      </footer>
    </section>
  )
}
