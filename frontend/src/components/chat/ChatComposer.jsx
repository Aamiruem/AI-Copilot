import { ArrowUp, AudioLines, Bot, Mic, MicOff, ShieldCheck, Square, Wand2, X } from 'lucide-react'
import { useEffect } from 'react'
import { ATTACHMENT_ACTIONS } from '../../lib/chatSuggestions'
import { modeById } from '../../lib/chatModes'
import { useI18n } from '../../lib/i18n'
import { AttachmentMenu } from './AttachmentMenu'
import { AttachmentPreview } from './AttachmentPreview'
import { ModeSelector } from './ModeSelector'
import { ToolsPanel } from './ToolsPanel'

const isData = (a) => a.kind === 'doc' && /\.(csv|tsv|xlsx|json)$/i.test(a.name)

/** Quick actions for what is attached and ready: [label, instruction, mode]. */
export function attachmentActions(list) {
  const ready = list.filter((a) => a.status === 'ready')
  if (!ready.length) return []
  const n = (k) => ready.filter((a) => a.kind === k).length
  const out = []
  if (n('image') > 1) out.push(...ATTACHMENT_ACTIONS.images)
  if (n('image')) out.push(...ATTACHMENT_ACTIONS.image)
  if (n('audio')) out.push(...ATTACHMENT_ACTIONS.audio)
  if (n('video')) out.push(...ATTACHMENT_ACTIONS.video)
  if (ready.some(isData)) out.push(...ATTACHMENT_ACTIONS.data)
  if (n('doc') > 1) out.push(...ATTACHMENT_ACTIONS.docs)
  if (ready.some((a) => a.kind === 'doc' && !isData(a))) out.push(...ATTACHMENT_ACTIONS.doc)
  return out.slice(0, 5)
}

/**
 * Floating chat composer: attachment previews (progress, retry, remove), quick actions for attached files, an
 * auto-growing textarea, and the toolbar — attach, tools, answer mode, dictation, voice conversation, send / stop.
 */
export function ChatComposer({
  inputRef,
  input,
  setInput,
  attachments,
  onPick,
  onFiles,
  onRemove,
  onRetry,
  onZoom,
  mode,
  setMode,
  caps,
  onTool,
  onCamera,
  onRecord,
  speech,
  onMic,
  onVoice,
  busy,
  onSend,
  onStop,
  onQuick,
  enterToSend,
  awaitingAnswers,
  useKnowledge,
  setUseKnowledge,
  speakReplies,
  setSpeakReplies,
  agentName,
  onClearAgent,
}) {
  const { t } = useI18n()
  useEffect(() => {
    // the textarea grows with its text (CSS caps the height)
    const el = inputRef.current
    if (!el) return
    el.style.height = 'auto'
    el.style.height = `${el.scrollHeight}px`
  }, [input, inputRef])
  const ready = attachments.some((a) => a.status === 'ready')
  const reading = attachments.some((a) => a.status === 'reading')
  const canSend = !busy && !reading && (input.trim() || ready)
  const quick = busy ? [] : attachmentActions(attachments)
  const current = modeById(mode)

  return (
    <div className="ac-composer-wrap">
      {awaitingAnswers && <div className="ac-composer-hint">{t('Answer the questions above to continue.')}</div>}
      <div className={`ac-composer ${busy ? 'busy' : ''}`}>
        {(attachments.length > 0 || current.id || agentName) && (
          <div className="ac-attachments">
            {agentName && (
              <span className="ac-mode-chip agent">
                <Bot size={13} aria-hidden="true" /> {agentName}
                <button aria-label="Let the orchestrator choose the agent" onClick={onClearAgent}>
                  <X size={12} />
                </button>
              </span>
            )}
            {current.id && (
              <span className="ac-mode-chip">
                <current.icon size={13} aria-hidden="true" /> {current.label}
                <button aria-label="Turn off the answer mode" onClick={() => setMode('')}>
                  <X size={12} />
                </button>
              </span>
            )}
            {attachments.map((a) => (
              <AttachmentPreview
                key={a.key}
                a={a}
                onRemove={() => onRemove(a)}
                onRetry={() => onRetry(a)}
                onZoom={onZoom}
              />
            ))}
          </div>
        )}
        {quick.length > 0 && (
          <div className="ac-quick" role="group" aria-label="Quick actions for your attachments">
            <Wand2 size={14} aria-hidden="true" />
            {quick.map(([label, text, m]) => (
              <button key={label} className="ac-chip" onClick={() => onQuick(text, m)}>
                {label}
              </button>
            ))}
          </div>
        )}
        <textarea
          ref={inputRef}
          value={input}
          onChange={(e) => setInput(e.target.value)}
          onKeyDown={(e) => {
            if (e.key !== 'Enter' || e.nativeEvent.isComposing) return
            const submit = enterToSend ? !e.shiftKey : e.ctrlKey || e.metaKey
            if (submit) {
              e.preventDefault()
              if (canSend) onSend()
            }
          }}
          onPaste={(e) => {
            const files = [...(e.clipboardData?.files || [])]
            if (files.length) {
              e.preventDefault()
              onFiles(files)
            }
          }}
          placeholder={speech.listening ? t('Listening…') : t('Message your AI assistant...')}
          rows={1}
          aria-label={t('Message your AI assistant...')}
        />
        <div className="ac-toolbar">
          <div className="ac-toolbar-left">
            <AttachmentMenu onPick={onPick} onCamera={onCamera} onRecord={onRecord} disabled={busy} />
            <ToolsPanel
              caps={caps}
              mode={mode}
              onTool={onTool}
              useKnowledge={useKnowledge}
              setUseKnowledge={setUseKnowledge}
              speakReplies={speakReplies}
              setSpeakReplies={setSpeakReplies}
              ttsSupported={speech.ttsSupported}
            />
            <ModeSelector mode={mode} setMode={setMode} />
          </div>
          <div className="ac-toolbar-right">
            <button
              className={`ac-tool-btn ${speech.listening ? 'rec' : ''}`}
              disabled={!speech.sttSupported}
              data-tip={
                speech.sttSupported
                  ? speech.listening
                    ? 'Stop dictation'
                    : 'Dictate'
                  : 'Voice input is not supported in this browser'
              }
              aria-label={speech.listening ? 'Stop dictation' : 'Dictate with your microphone'}
              aria-pressed={speech.listening}
              onClick={onMic}
            >
              {speech.listening ? <MicOff size={18} /> : <Mic size={18} />}
            </button>
            <button
              className="ac-tool-btn"
              data-tip="Voice conversation"
              aria-label="Start a voice conversation"
              onClick={onVoice}
              disabled={busy}
            >
              <AudioLines size={18} />
            </button>
            {busy ? (
              <button className="ac-send stop" onClick={onStop} aria-label="Stop generating" data-tip="Stop (Esc)">
                <Square size={14} fill="currentColor" />
              </button>
            ) : (
              <button
                className="ac-send"
                onClick={onSend}
                disabled={!canSend}
                aria-label="Send message"
                data-tip={reading ? 'Wait until the attachments are ready' : 'Send (Enter)'}
              >
                <ArrowUp size={19} />
              </button>
            )}
          </div>
        </div>
      </div>
      <p className="ac-composer-foot">
        <ShieldCheck size={12} aria-hidden="true" />{' '}
        {enterToSend ? t('Enter to send · Shift + Enter for a new line') : t('Ctrl + Enter to send')} ·{' '}
        {t('Risky actions require your approval')}
      </p>
    </div>
  )
}
