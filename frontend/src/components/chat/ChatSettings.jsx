import { Settings, Trash2, X } from 'lucide-react'
import { useEffect, useRef, useState } from 'react'
import { api } from '../../lib/api'
import { MODES } from '../../lib/chatTools'
import { LANGUAGES, resetChatSettings, useChatSettings } from '../../lib/chatSettings'
import { toast } from '../../lib/toast'

/** AI Chat settings: model, answer mode / style / length / language, voice, input, speech-to-text, privacy. */
export function ChatSettings({ open, onClose, onHistoryCleared, goMemory }) {
  const [s, set] = useChatSettings()
  const [models, setModels] = useState(null)
  const [voices, setVoices] = useState([])
  const [confirm, setConfirm] = useState(false)
  const closeRef = useRef(onClose)
  closeRef.current = onClose
  useEffect(() => {
    if (!open) return undefined
    api('/api/chat/models')
      .then(setModels)
      .catch(() => setModels({ models: [], note: 'Could not load the model list.' }))
    const synth = window.speechSynthesis
    const fill = () => setVoices(synth?.getVoices?.() || [])
    fill()
    synth?.addEventListener?.('voiceschanged', fill)
    const esc = (e) => e.key === 'Escape' && closeRef.current()
    document.addEventListener('keydown', esc)
    return () => {
      synth?.removeEventListener?.('voiceschanged', fill)
      document.removeEventListener('keydown', esc)
    }
  }, [open])
  if (!open) return null

  async function clearHistory() {
    try {
      const r = await api('/api/conversations?confirm=delete-all', { method: 'DELETE' })
      toast.ok(`Deleted ${r.deleted} conversation${r.deleted === 1 ? '' : 's'}.`)
      setConfirm(false)
      onHistoryCleared?.()
    } catch (e) {
      toast.err(e)
    }
  }
  const field = (label, control, hint) => (
    <label className="cset-field">
      <span>{label}</span>
      {control}
      {hint && <small>{hint}</small>}
    </label>
  )
  const select = (key, options) => (
    <select value={s[key]} onChange={(e) => set({ [key]: e.target.value })}>
      {options.map(([v, l]) => (
        <option key={v} value={v}>
          {l}
        </option>
      ))}
    </select>
  )
  const toggle = (key, label, hint) => (
    <label className="cset-toggle">
      <input type="checkbox" checked={Boolean(s[key])} onChange={(e) => set({ [key]: e.target.checked })} />
      <span>
        <b>{label}</b>
        {hint && <small>{hint}</small>}
      </span>
    </label>
  )

  return (
    <div className="study-modal" role="dialog" aria-modal="true" aria-label="Chat settings" onClick={onClose}>
      <div className="study-card cset" onClick={(e) => e.stopPropagation()}>
        <div className="study-head">
          <b>
            <Settings size={18} /> Chat settings
          </b>
          <button className="icon-btn" aria-label="Close" onClick={onClose}>
            <X size={18} />
          </button>
        </div>

        <h4>AI model</h4>
        {models === null ? (
          <p className="muted small">Loading models…</p>
        ) : (
          field(
            'Model',
            <select value={s.model} onChange={(e) => set({ model: e.target.value })} disabled={!models.models?.length}>
              <option value="">Server default{models.default ? ` (${models.default})` : ''}</option>
              {(models.models || []).map((m) => (
                <option key={m.id} value={m.id}>
                  {m.id} · {m.source}
                </option>
              ))}
            </select>,
            models.note ||
              (models.provider ? `Provider: ${models.provider}. Fallback is automatic when one is configured.` : ''),
          )
        )}

        <h4>Answers</h4>
        <div className="cset-grid">
          {field(
            'Default answer mode',
            select(
              'mode',
              MODES.map((m) => [m.id, m.label]),
            ),
          )}
          {field(
            'Style',
            select('style', [
              ['balanced', 'Balanced'],
              ['professional', 'Professional'],
              ['friendly', 'Friendly'],
              ['technical', 'Technical / expert'],
              ['simple', 'Simple / beginner'],
            ]),
          )}
          {field(
            'Length',
            select('length', [
              ['short', 'Short'],
              ['medium', 'Medium'],
              ['detailed', 'Detailed'],
            ]),
          )}
          {field('Reply language', select('language', LANGUAGES))}
        </div>
        {toggle('useKnowledge', 'Use my knowledge base', 'Answers can cite documents you uploaded.')}

        <h4>Voice</h4>
        {toggle('speakReplies', 'Read answers aloud automatically')}
        <div className="cset-grid">
          {field(
            'Voice',
            <select value={s.voice} onChange={(e) => set({ voice: e.target.value })} disabled={!voices.length}>
              <option value="">Browser default</option>
              {voices.map((v) => (
                <option key={v.name} value={v.name}>
                  {v.name} ({v.lang})
                </option>
              ))}
            </select>,
          )}
          {field(
            `Speed ${Number(s.rate).toFixed(1)}×`,
            <input
              type="range"
              min="0.6"
              max="1.6"
              step="0.1"
              value={s.rate}
              onChange={(e) => set({ rate: Number(e.target.value) })}
            />,
          )}
        </div>
        {field(
          'Speech-to-text for audio and video files',
          select('transcriber', [
            ['tiny', 'Fast (Whisper tiny, ~40 MB once)'],
            ['base', 'More accurate (Whisper base, ~80 MB once)'],
          ]),
          'Runs on your device. The model downloads the first time and is cached by the browser.',
        )}

        <h4>Input and layout</h4>
        {toggle('enterToSend', 'Enter sends, Shift + Enter adds a new line', 'Off: Ctrl / ⌘ + Enter sends.')}
        {toggle('sidebar', 'Show the conversation list')}
        {toggle('trace', 'Show the live trace panel')}

        <h4>Privacy and data</h4>
        <p className="muted small">
          Conversations are stored on your account only. Photos, audio and video are read on your device; only the text
          read from them is sent. Passwords and tokens are never stored in chat settings.
        </p>
        <div className="row" style={{ gap: 8, flexWrap: 'wrap' }}>
          {goMemory && (
            <button className="btn ghost sm" onClick={goMemory}>
              Review what the AI remembers
            </button>
          )}
          <button
            className="btn ghost sm"
            onClick={() => {
              resetChatSettings()
              toast.ok('Settings reset')
            }}
          >
            Reset settings
          </button>
          {confirm ? (
            <>
              <button className="btn danger sm" onClick={() => void clearHistory()}>
                <Trash2 size={14} /> Yes, delete every conversation
              </button>
              <button className="btn ghost sm" onClick={() => setConfirm(false)}>
                Keep them
              </button>
            </>
          ) : (
            <button className="btn ghost sm" onClick={() => setConfirm(true)}>
              <Trash2 size={14} /> Clear chat history…
            </button>
          )}
        </div>
      </div>
    </div>
  )
}
