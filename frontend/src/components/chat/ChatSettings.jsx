import { Brain, Mic, Palette, Settings, Shield, Trash2 } from 'lucide-react'
import { useEffect, useState } from 'react'
import { api } from '../../lib/api'
import { MODES } from '../../lib/chatModes'
import { CHAT_ACCENTS, LANGUAGES, resetChatSettings, useChatSettings } from '../../lib/chatSettings'
import { getTheme, onThemeChange, setThemeMode } from '../../lib/theme'
import { toast } from '../../lib/toast'
import { ChatModal } from './ChatModal'

const TABS = [
  ['appearance', 'Appearance', Palette],
  ['ai', 'AI preferences', Brain],
  ['voice', 'Voice', Mic],
  ['privacy', 'Privacy', Shield],
]

/** AI Chat settings: appearance, AI preferences, voice and privacy. Everything applies immediately. */
export function ChatSettings({
  onClose,
  initialTab = 'appearance',
  caps,
  go,
  confirm,
  onHistoryCleared,
  onSavedCleared,
}) {
  const [s, set] = useChatSettings()
  const [tab, setTab] = useState(initialTab)
  const [theme, setTheme] = useState(getTheme().mode)
  const [voices, setVoices] = useState([])
  const [mics, setMics] = useState([])
  useEffect(() => onThemeChange((t) => setTheme(t.mode)), [])
  useEffect(() => {
    const synth = window.speechSynthesis
    const fill = () => setVoices(synth?.getVoices?.() || [])
    fill()
    synth?.addEventListener?.('voiceschanged', fill)
    return () => synth?.removeEventListener?.('voiceschanged', fill)
  }, [])
  const listMics = () =>
    navigator.mediaDevices
      ?.enumerateDevices?.()
      .then((d) => setMics(d.filter((x) => x.kind === 'audioinput')))
      .catch(() => setMics([]))
  useEffect(() => {
    if (tab === 'voice') void listMics()
  }, [tab])

  async function allowMic() {
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: s.micId ? { deviceId: s.micId } : true })
      stream.getTracks().forEach((t) => t.stop())
      toast.ok('Microphone works')
      void listMics()
    } catch (e) {
      toast.err(e.name === 'NotAllowedError' ? 'Microphone access was blocked in the browser.' : e.message)
    }
  }
  async function clearHistory() {
    const ok = await confirm({
      title: 'Delete every conversation?',
      body: 'All your chats and their messages will be permanently deleted. Saved responses are kept.',
      confirmLabel: 'Delete all chats',
      danger: true,
      icon: Trash2,
    })
    if (!ok) return
    try {
      const r = await api('/api/conversations?confirm=delete-all', { method: 'DELETE' })
      toast.ok(`Deleted ${r.deleted} conversation${r.deleted === 1 ? '' : 's'}.`)
      onHistoryCleared?.()
    } catch (e) {
      toast.err(e)
    }
  }
  async function clearSaved() {
    const ok = await confirm({
      title: 'Delete all saved responses?',
      body: 'Every answer you saved will be permanently deleted.',
      confirmLabel: 'Delete saved responses',
      danger: true,
      icon: Trash2,
    })
    if (!ok) return
    try {
      const r = await api('/api/chat/saved?confirm=delete-all', { method: 'DELETE' })
      toast.ok(`Deleted ${r.deleted} saved response${r.deleted === 1 ? '' : 's'}.`)
      onSavedCleared?.()
    } catch (e) {
      toast.err(e)
    }
  }

  const field = (label, control, hint) => (
    <label className="ac-field">
      <span>{label}</span>
      {control}
      {hint && <small>{hint}</small>}
    </label>
  )
  const select = (key, options, extra = {}) => (
    <select value={s[key]} onChange={(e) => set({ [key]: e.target.value })} {...extra}>
      {options.map(([v, l]) => (
        <option key={v} value={v}>
          {l}
        </option>
      ))}
    </select>
  )
  const toggle = (key, label, hint) => (
    <button
      className={`ac-switch-row ${s[key] ? 'on' : ''}`}
      role="switch"
      aria-checked={Boolean(s[key])}
      onClick={() => set({ [key]: !s[key] })}
    >
      <span>
        <b>{label}</b>
        {hint && <small>{hint}</small>}
      </span>
      <i className="ac-switch" aria-hidden="true" />
    </button>
  )
  const segmented = (value, options, onPick, label) => (
    <div className="ac-seg" role="radiogroup" aria-label={label}>
      {options.map(([v, l]) => (
        <button
          key={v}
          role="radio"
          aria-checked={value === v}
          className={value === v ? 'on' : ''}
          onClick={() => onPick(v)}
        >
          {l}
        </button>
      ))}
    </div>
  )
  const models = caps?.model?.models || []

  return (
    <ChatModal title="Chat settings" icon={Settings} size="lg" onClose={onClose} className="ac-settings">
      <div className="ac-settings-layout">
        <div className="ac-settings-tabs" role="tablist" aria-label="Settings sections">
          {TABS.map(([id, label, Icon]) => (
            <button
              key={id}
              role="tab"
              aria-selected={tab === id}
              className={tab === id ? 'on' : ''}
              onClick={() => setTab(id)}
            >
              <Icon size={16} aria-hidden="true" /> {label}
            </button>
          ))}
        </div>
        <div className="ac-settings-pane" role="tabpanel">
          {tab === 'appearance' && (
            <>
              <h3>Theme</h3>
              {segmented(
                theme,
                [
                  ['dark', 'Dark'],
                  ['light', 'Light'],
                  ['system', 'System'],
                  ['jarvis', 'JARVIS'],
                ],
                setThemeMode,
                'Theme',
              )}
              <h3>Accent colour</h3>
              <div className="ac-swatches" role="radiogroup" aria-label="Accent colour">
                {CHAT_ACCENTS.map(([id, label, a, b]) => (
                  <button
                    key={id}
                    role="radio"
                    aria-checked={s.accent === id}
                    aria-label={label}
                    data-tip={label}
                    className={`ac-swatch ${s.accent === id ? 'on' : ''}`}
                    style={{ background: `linear-gradient(135deg, ${a}, ${b})` }}
                    onClick={() => set({ accent: id })}
                  />
                ))}
              </div>
              <h3>Text size</h3>
              {segmented(
                s.fontSize,
                [
                  ['sm', 'Small'],
                  ['md', 'Medium'],
                  ['lg', 'Large'],
                ],
                (v) => set({ fontSize: v }),
                'Text size',
              )}
              <h3>Message density</h3>
              {segmented(
                s.density,
                [
                  ['comfortable', 'Comfortable'],
                  ['compact', 'Compact'],
                ],
                (v) => set({ density: v }),
                'Message density',
              )}
              <h3>Layout</h3>
              {toggle('showSuggestions', 'Show starting points on a new chat')}
              {toggle('trace', 'Show the live agent trace', 'Plans, agents and tools as they run (wide screens)')}
            </>
          )}

          {tab === 'ai' && (
            <>
              <h3>Model</h3>
              {field(
                'Default model',
                <select value={s.model} onChange={(e) => set({ model: e.target.value })} disabled={!models.length}>
                  <option value="">Smart Auto{caps?.model?.default ? ` (${caps.model.default})` : ''}</option>
                  {models.map((m) => (
                    <option key={m.id} value={m.id}>
                      {m.id}
                    </option>
                  ))}
                </select>,
                caps?.model?.note || 'Only models configured on this server are listed.',
              )}
              <h3>Answers</h3>
              <div className="ac-grid-2">
                {field(
                  'Default mode',
                  select(
                    'mode',
                    MODES.map((m) => [m.id, m.label]),
                  ),
                  'Used for every new chat',
                )}
                {field(
                  'Response style',
                  select('style', [
                    ['balanced', 'Balanced'],
                    ['professional', 'Professional'],
                    ['friendly', 'Friendly'],
                    ['technical', 'Technical / expert'],
                    ['simple', 'Simple / beginner'],
                  ]),
                )}
                {field(
                  'Response length',
                  select('length', [
                    ['short', 'Short'],
                    ['medium', 'Medium'],
                    ['detailed', 'Detailed'],
                  ]),
                )}
                {field('Language', select('language', LANGUAGES), 'The language answers are written in')}
              </div>
              <h3>Input</h3>
              {toggle('enterToSend', 'Enter sends, Shift + Enter adds a new line', 'Off: Ctrl / ⌘ + Enter sends.')}
              {toggle('useKnowledge', 'Use my knowledge base', 'Answers can cite documents you uploaded.')}
              {toggle(
                'detectObjects',
                'Detect objects in photos on this device',
                'Downloads a small vision model once; photos never leave your device for this.',
              )}
            </>
          )}

          {tab === 'voice' && (
            <>
              <h3>Speech</h3>
              {toggle('speakReplies', 'Read answers aloud automatically')}
              <div className="ac-grid-2">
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
                  voices.length ? '' : 'This browser offers no speech voices.',
                )}
                {field(
                  `Speech speed · ${Number(s.rate).toFixed(1)}×`,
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
              <h3>Microphone</h3>
              <div className="ac-grid-2">
                {field(
                  'Microphone for recordings',
                  <select value={s.micId} onChange={(e) => set({ micId: e.target.value })}>
                    <option value="">System default</option>
                    {mics
                      .filter((d) => d.deviceId && d.deviceId !== 'default')
                      .map((d, i) => (
                        <option key={d.deviceId} value={d.deviceId}>
                          {d.label || `Microphone ${i + 1}`}
                        </option>
                      ))}
                  </select>,
                  mics.some((d) => d.label) ? '' : 'Allow microphone access to see device names.',
                )}
                <div className="ac-field">
                  <span>Check</span>
                  <button className="ac-btn ghost" onClick={() => void allowMic()}>
                    <Mic size={15} /> Test microphone
                  </button>
                </div>
              </div>
              {field(
                'Speech-to-text for audio and video files',
                select('transcriber', [
                  ['tiny', 'Fast (Whisper tiny, ~40 MB once)'],
                  ['base', 'More accurate (Whisper base, ~80 MB once)'],
                ]),
                'Runs on your device. The model downloads the first time and is cached by the browser.',
              )}
            </>
          )}

          {tab === 'privacy' && (
            <>
              <h3>Memory</h3>
              <p className="ac-muted ac-small">
                The assistant only remembers facts you approved. Review or delete them any time.
              </p>
              <button className="ac-btn ghost" onClick={() => (onClose(), go?.('memory'))}>
                <Brain size={15} /> Review what the AI remembers
              </button>
              <h3>Files</h3>
              <p className="ac-muted ac-small">
                Documents you attach are stored in your knowledge base so you can ask about them later. Photos, audio
                and video are read on your device; only the text read from them is sent.
              </p>
              <button className="ac-btn ghost" onClick={() => (onClose(), go?.('knowledge'))}>
                Manage stored files
              </button>
              <h3>Conversation history and data</h3>
              <p className="ac-muted ac-small">
                Conversations are stored on your account only. Share links show a conversation read-only until you turn
                them off.
              </p>
              <div className="ac-row wrap">
                <button className="ac-btn ghost danger-text" onClick={() => void clearHistory()}>
                  <Trash2 size={15} /> Delete all chats…
                </button>
                <button className="ac-btn ghost danger-text" onClick={() => void clearSaved()}>
                  <Trash2 size={15} /> Delete saved responses…
                </button>
                <button
                  className="ac-btn ghost"
                  onClick={() => {
                    resetChatSettings()
                    toast.ok('Chat settings reset to defaults')
                  }}
                >
                  Reset chat settings
                </button>
              </div>
            </>
          )}
        </div>
      </div>
    </ChatModal>
  )
}
