import {
  Bookmark,
  BookmarkCheck,
  Check,
  Copy,
  Download,
  FileText,
  Globe,
  Languages,
  MessageSquareWarning,
  MoreHorizontal,
  Pencil,
  Printer,
  RefreshCw,
  Share2,
  Sparkles,
  Square,
  StepForward,
  ThumbsDown,
  ThumbsUp,
  Volume2,
} from 'lucide-react'
import { memo, useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react'
import { api } from '../../lib/api'
import { agentColor } from '../../lib/agents'
import { BRAND } from '../../lib/brand'
import { clockTime, extractSources, safeName, saveText } from '../../lib/chatHistory'
import { LANGUAGES } from '../../lib/chatSettings'
import { useI18n } from '../../lib/i18n'
import { toast } from '../../lib/toast'
import { Markdown } from '../Markdown'
import { AiOrb } from './AiOrb'
import { useDismiss } from './ChatModal'

async function copyText(text, t) {
  try {
    await navigator.clipboard.writeText(text)
    toast.ok(t('Copied to clipboard'))
    return true
  } catch {
    toast.err('Copy failed: the browser blocked clipboard access.')
    return false
  }
}

/** Grows the edit box with its text (up to 60% of the screen, then it scrolls) and puts the cursor at the end. */
function EditBox({ value, onChange, onCancel, onSubmit }) {
  const box = useRef(null)
  const first = useRef(true)
  const fit = useCallback(() => {
    const el = box.current
    if (!el) return
    el.style.height = 'auto'
    const max = Math.round(window.innerHeight * 0.6)
    el.style.height = `${Math.min(el.scrollHeight + 2, max)}px`
    el.style.overflowY = el.scrollHeight + 2 > max ? 'auto' : 'hidden'
  }, [])
  useEffect(() => {
    window.addEventListener('resize', fit)
    return () => window.removeEventListener('resize', fit)
  }, [fit])
  useLayoutEffect(() => {
    const el = box.current
    if (!el) return
    fit()
    if (first.current) {
      first.current = false
      el.focus()
      el.setSelectionRange(el.value.length, el.value.length)
    }
  }, [value, fit])
  return (
    <textarea
      ref={box}
      value={value}
      rows={2}
      onChange={(e) => onChange(e.target.value)}
      aria-label="Edit your message"
      onKeyDown={(e) => {
        if (e.key === 'Escape') onCancel()
        else if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) {
          e.preventDefault()
          onSubmit()
        }
      }}
    />
  )
}

/** The user's message: attachments, text, time, copy and (for the last one) edit-and-resend. */
export const UserMessage = memo(function UserMessage({ m, canEdit, onEdit, onZoom, initial }) {
  const { t } = useI18n()
  const [editing, setEditing] = useState(false)
  const [draft, setDraft] = useState('')
  const [copied, setCopied] = useState(false)
  const [text, attachedNote] = m.content.split('\n\n📎 Attached:')
  return (
    <div className="ac-msg user">
      <div className={`ac-msg-col${editing ? ' is-editing' : ''}`}>
        {m.media?.length > 0 && (
          <div className="ac-user-media">
            {m.media.map((x, i) =>
              x.kind === 'video' && x.url ? (
                <video key={i} src={x.url} controls playsInline poster={x.preview || undefined} />
              ) : x.kind === 'audio' && x.url ? (
                <audio key={i} src={x.url} controls />
              ) : x.preview ? (
                <button key={i} className="ac-user-thumb" onClick={() => onZoom({ src: x.preview, name: x.name })}>
                  <img src={x.preview} alt={x.name} />
                </button>
              ) : null,
            )}
          </div>
        )}
        {editing ? (
          <form
            className="ac-bubble editing"
            onSubmit={(e) => {
              e.preventDefault()
              if (!draft.trim()) return
              setEditing(false)
              onEdit(draft)
            }}
          >
            <EditBox
              value={draft}
              onChange={setDraft}
              onCancel={() => setEditing(false)}
              onSubmit={() => {
                if (!draft.trim()) return
                setEditing(false)
                onEdit(draft)
              }}
            />
            <div className="ac-edit-actions">
              <span className="ac-edit-hint">Ctrl + Enter to resend · Esc to cancel</span>
              <button type="button" className="ac-btn ghost sm" onClick={() => setEditing(false)}>
                Cancel
              </button>
              <button className="ac-btn primary sm" disabled={!draft.trim()}>
                Save and resend
              </button>
            </div>
          </form>
        ) : (
          <div className="ac-bubble">
            {text}
            {attachedNote !== undefined && <span className="ac-bubble-att">📎 {attachedNote.trim()}</span>}
          </div>
        )}
        {!editing && (
          <div className="ac-actions user" role="toolbar" aria-label="Message actions">
            {m.created_at && <time dateTime={m.created_at}>{clockTime(m.created_at)}</time>}
            <button
              className="ac-act"
              data-tip={t('Copy')}
              aria-label={t('Copy')}
              onClick={async () => {
                if (await copyText(text.trim(), t)) {
                  setCopied(true)
                  setTimeout(() => setCopied(false), 1500)
                }
              }}
            >
              {copied ? <Check size={15} /> : <Copy size={15} />}
            </button>
            {canEdit && (
              <button
                className="ac-act"
                data-tip="Edit and resend"
                aria-label="Edit message"
                onClick={() => {
                  setDraft(text.trim())
                  setEditing(true)
                }}
              >
                <Pencil size={15} />
              </button>
            )}
          </div>
        )}
      </div>
      <span className="ac-avatar user" aria-hidden="true">
        {initial}
      </span>
    </div>
  )
})

/** Links the answer actually cites, as compact cards. */
function SourceCards({ text }) {
  const sources = extractSources(text)
  if (sources.length < 1) return null
  return (
    <div className="ac-sources" aria-label="Sources">
      <span className="ac-sources-label">
        <Globe size={13} aria-hidden="true" /> Sources
      </span>
      {sources.map((s, i) => (
        <a key={s.url} className="ac-source" href={s.url} target="_blank" rel="noopener noreferrer">
          <span className="ac-source-n">{i + 1}</span>
          <span className="ac-source-text">
            <b>{s.title}</b>
            <small>{s.host}</small>
          </span>
        </a>
      ))}
    </div>
  )
}

const REWRITES = [
  ['improve', Sparkles, 'Improve answer'],
  ['shorter', FileText, 'Make shorter'],
  ['longer', FileText, 'Make longer'],
  ['simple', Sparkles, 'Explain simply'],
]

/** An answer: avatar, agent name, rich Markdown, sources, and the response toolbar. */
export const AIMessage = memo(function AIMessage({
  m,
  agent,
  isLast,
  busy,
  reading,
  onRead,
  onStopReading,
  onRegenerate,
  onRewrite,
  onContinue,
  onFeedback,
  onSave,
  saved,
  ttsSupported,
  title,
}) {
  const { t } = useI18n()
  const [copied, setCopied] = useState(false)
  const [noteOpen, setNoteOpen] = useState(false)
  const [note, setNote] = useState(m.feedback?.comment || '')
  const [more, setMore] = useState(false)
  const [translate, setTranslate] = useState(false)
  const ref = useRef(null)
  const wrap = useRef(null)
  const closeMore = useCallback((v) => {
    setMore(v)
    setTranslate(false)
  }, [])
  useDismiss(more, closeMore, wrap)
  const color = agent ? agentColor(agent.id) : null
  const rating = m.feedback?.rating ?? null
  const fileBase = safeName(title, 'answer')

  async function rate(value, comment = '') {
    if (!m.id) return
    try {
      if (rating === value && !comment) {
        await api(`/api/messages/${m.id}/feedback`, { method: 'DELETE' })
        onFeedback(m.id, null)
        setNoteOpen(false)
        return
      }
      const r = await api(`/api/messages/${m.id}/feedback`, { method: 'PUT', json: { rating: value, comment } })
      onFeedback(m.id, { rating: r.rating, comment: r.comment })
      if (value < 0 && !comment) setNoteOpen(true)
      if (comment) {
        setNoteOpen(false)
        toast.ok(t('Thanks — future answers will take this into account.'))
      }
    } catch (e) {
      toast.err(e)
    }
  }
  async function share() {
    setMore(false)
    if (navigator.share) {
      try {
        await navigator.share({ title: title || `Answer from ${BRAND.name}`, text: m.content })
        return
      } catch (e) {
        if (e.name === 'AbortError') return
      }
    }
    await copyText(m.content, t)
  }
  function printAnswer() {
    setMore(false)
    const el = ref.current
    el?.classList.add('print-target')
    document.body.classList.add('print-chat', 'print-one')
    window.addEventListener(
      'afterprint',
      () => {
        el?.classList.remove('print-target')
        document.body.classList.remove('print-chat', 'print-one')
      },
      { once: true },
    )
    window.print()
  }
  const act = (fn) => () => {
    setMore(false)
    fn()
  }

  return (
    <div className="ac-msg assistant" ref={ref}>
      <span className="ac-avatar ai" aria-hidden="true" style={color ? { '--ring': color } : undefined}>
        <AiOrb size={30} />
      </span>
      <div className="ac-msg-col">
        <div className="ac-msg-name">
          <b style={color ? { color } : undefined}>{agent ? agent.name : BRAND.name}</b>
          {m.created_at && <time dateTime={m.created_at}>{clockTime(m.created_at)}</time>}
          {m.status === 'cancelled' && <span className="ac-tag warn">Stopped</span>}
        </div>
        <div className="ac-answer">
          <Markdown text={m.content} />
        </div>
        <SourceCards text={m.content} />
        <div className="ac-actions" role="toolbar" aria-label="Answer actions" ref={wrap}>
          <button
            className="ac-act"
            data-tip={t('Copy')}
            aria-label={t('Copy')}
            onClick={async () => {
              if (await copyText(m.content, t)) {
                setCopied(true)
                setTimeout(() => setCopied(false), 1500)
              }
            }}
          >
            {copied ? <Check size={15} /> : <Copy size={15} />}
          </button>
          {ttsSupported &&
            (reading ? (
              <button className="ac-act on" data-tip="Stop reading" aria-label="Stop reading" onClick={onStopReading}>
                <Square size={13} />
              </button>
            ) : (
              <button className="ac-act" data-tip="Read aloud" aria-label="Read aloud" onClick={onRead}>
                <Volume2 size={15} />
              </button>
            ))}
          {isLast && (
            <button
              className="ac-act"
              data-tip={t('Regenerate')}
              aria-label={t('Regenerate')}
              onClick={onRegenerate}
              disabled={busy}
            >
              <RefreshCw size={15} />
            </button>
          )}
          {m.id && (
            <>
              <button
                className={`ac-act ${rating === 1 ? 'on good' : ''}`}
                data-tip={t('Helpful')}
                aria-label={t('Helpful')}
                aria-pressed={rating === 1}
                onClick={() => void rate(1)}
              >
                <ThumbsUp size={15} />
              </button>
              <button
                className={`ac-act ${rating === -1 ? 'on bad' : ''}`}
                data-tip={t('Not helpful')}
                aria-label={t('Not helpful')}
                aria-pressed={rating === -1}
                onClick={() => void rate(-1)}
              >
                <ThumbsDown size={15} />
              </button>
            </>
          )}
          <button className="ac-act" data-tip="Share" aria-label="Share answer" onClick={() => void share()}>
            <Share2 size={15} />
          </button>
          {m.id && (
            <button
              className={`ac-act ${saved ? 'on' : ''}`}
              data-tip={saved ? 'Saved — click to remove' : 'Save response'}
              aria-label={saved ? 'Remove from saved responses' : 'Save response'}
              aria-pressed={Boolean(saved)}
              onClick={() => onSave(m)}
            >
              {saved ? <BookmarkCheck size={15} /> : <Bookmark size={15} />}
            </button>
          )}
          <span className="ac-menu-wrap">
            <button
              className={`ac-act ${more ? 'on' : ''}`}
              data-tip="More actions"
              aria-label="More actions"
              aria-haspopup="menu"
              aria-expanded={more}
              onClick={() => setMore(!more)}
            >
              <MoreHorizontal size={15} />
            </button>
            {more && (
              <div className="ac-menu ac-answer-menu" role="menu">
                {translate ? (
                  <>
                    <button role="menuitem" className="ac-menu-back" onClick={() => setTranslate(false)}>
                      ← Translate into…
                    </button>
                    <div className="ac-lang-grid">
                      {LANGUAGES.filter(([c]) => c).map(([c, label]) => (
                        <button
                          key={c}
                          role="menuitem"
                          disabled={busy}
                          onClick={act(() => onRewrite('translate', label))}
                        >
                          {label}
                        </button>
                      ))}
                    </div>
                  </>
                ) : (
                  <>
                    {isLast && (
                      <button role="menuitem" disabled={busy} onClick={act(onContinue)}>
                        <StepForward size={15} /> Continue
                      </button>
                    )}
                    {REWRITES.map(([kind, Icon, label]) => (
                      <button key={kind} role="menuitem" disabled={busy} onClick={act(() => onRewrite(kind))}>
                        <Icon size={15} /> {label}
                      </button>
                    ))}
                    <button role="menuitem" disabled={busy} onClick={() => setTranslate(true)}>
                      <Languages size={15} /> Translate…
                    </button>
                    <div className="ac-menu-sep" />
                    <button role="menuitem" onClick={act(() => saveText(m.content, `${fileBase}.md`, 'text/markdown'))}>
                      <Download size={15} /> Download as Markdown
                    </button>
                    <button role="menuitem" onClick={act(() => saveText(m.content, `${fileBase}.txt`))}>
                      <FileText size={15} /> Download as text
                    </button>
                    <button role="menuitem" onClick={printAnswer}>
                      <Printer size={15} /> Save as PDF / print
                    </button>
                    {m.id && (
                      <button role="menuitem" onClick={act(() => setNoteOpen(true))}>
                        <MessageSquareWarning size={15} /> Give detailed feedback
                      </button>
                    )}
                  </>
                )}
              </div>
            )}
          </span>
        </div>
        {noteOpen && (
          <form
            className="ac-feedback"
            onSubmit={(e) => {
              e.preventDefault()
              void rate(rating ?? -1, note.trim())
            }}
          >
            <input
              value={note}
              onChange={(e) => setNote(e.target.value)}
              maxLength={1000}
              placeholder={t('What could be better? (optional)')}
              aria-label={t('What could be better? (optional)')}
              autoFocus
            />
            <button className="ac-btn ghost sm" disabled={!note.trim()}>
              {t('Save note')}
            </button>
          </form>
        )}
      </div>
    </div>
  )
})

/** The answer while it streams in. */
export function StreamingMessage({ text }) {
  return (
    <div className="ac-msg assistant streaming" aria-live="polite">
      <span className="ac-avatar ai" aria-hidden="true">
        <AiOrb size={30} state="speaking" />
      </span>
      <div className="ac-msg-col">
        <div className="ac-msg-name">
          <b>{BRAND.name}</b>
        </div>
        <div className="ac-answer">
          <Markdown text={text} streaming />
          <span className="ac-caret" aria-hidden="true" />
        </div>
      </div>
    </div>
  )
}

const TOOL_LABEL = {
  web_search: 'Searching available sources…',
  fetch_url: 'Reading a web page…',
  knowledge_search: 'Searching your documents…',
  run_python: 'Running code…',
  calculator: 'Calculating…',
  profile_csv: 'Analyzing the data…',
  sql_query: 'Querying the data…',
  read_file: 'Reading a file…',
  write_file: 'Preparing your file…',
  draft_email: 'Drafting the email…',
  weather: 'Checking the weather…',
}

/**
 * What the assistant is doing right now, derived only from real run events (phase, running agents, the tool in
 * use) and the request itself — never a simulated progress script.
 */
export function activityLabel({ trace, streaming, hadFiles, t = (s, v) => s.replace(/\{(\w+)\}/g, (_, k) => v?.[k]) }) {
  if (streaming) return t('Generating your response…')
  const tool = [...(trace.tools || [])].reverse().find((x) => x.status === 'running' || x.status === 'approval')
  if (tool?.status === 'approval') return t('Waiting for your approval to use {tool}…', { tool: tool.tool })
  if (tool) return t(TOOL_LABEL[tool.tool] || 'Using {tool}…', { tool: tool.tool })
  const running = trace.steps.filter((s) => s.status === 'running').map((s) => s.agent)
  if (running.length > 1)
    return t('{n} agents working in parallel: {list}…', { n: running.length, list: running.join(', ') })
  if (running.length === 1) return t('{agent} is working…', { agent: running[0] })
  if (['verify', 'deliver'].includes(trace.phase)) return t('Reviewing and combining results…')
  if (trace.phase === 'plan' || trace.phase === 'delegate') return t('Planning the answer…')
  if (hadFiles && ['receive', 'understand', 'pending', undefined, null, ''].includes(trace.phase))
    return t('Analyzing uploaded files…')
  return t('Understanding your question…')
}

export function ThinkingIndicator({ label }) {
  return (
    <div className="ac-thinking" role="status" aria-live="polite">
      <AiOrb size={26} state="thinking" />
      <span className="ac-thinking-text">{label}</span>
      <span className="ac-wave" aria-hidden="true">
        <i />
        <i />
        <i />
        <i />
      </span>
    </div>
  )
}
