// Voice intelligence: English + Hindi + Hinglish. Wake word, continuous conversation, interruption, speed,
// read-aloud mode, language detection and the voice/text history.
import { AudioLines, Ear, History, Languages, Loader2, Mic, MicOff, Repeat, Volume2, VolumeX } from 'lucide-react'
import { useEffect, useRef, useState } from 'react'
import { api } from '../../lib/api'
import { toast } from '../../lib/toast'
import { useVoiceCommand } from '../../lib/useVoiceCommand'
import { RunCard, StatusBadge, timeAgo, useAgentRun } from './hub'
import { Empty, Section, useLife } from './shared'

const MALE = [
  ['natural', 'JARVIS Natural — Indian English (Prabhat)'],
  ['professional', 'JARVIS Professional — British (Ryan)'],
  ['deep', 'JARVIS Deep — American (Christopher)'],
  ['command', 'JARVIS Command — American (Guy)'],
  ['calm', 'JARVIS Calm — British (Thomas)'],
  ['instructor', 'Instructor — Indian English, slower'],
]
const SAMPLES = [
  ['English', 'Good evening, Sir. Your tasks for tomorrow are ready, and you have one interview at eleven.'],
  ['हिन्दी', 'नमस्ते सर। कल के लिए आपकी पढ़ाई का शेड्यूल तैयार है।'],
  [
    'Hinglish',
    'Certainly, sir. Kal ke liye Python practice, AI/ML concepts aur ek practical project ka schedule bana diya hai.',
  ],
]
const PIPELINE = [
  'Microphone',
  'Wake word',
  'Speech recognition',
  'Language detection',
  'Intent & context',
  'JARVIS brain',
  'Natural voice',
  'Speaker',
]

export function Voice({ version, refresh, speak, jv, prefs, savePrefs, voiceOn, toggleVoice }) {
  const hist = useLife('/api/life/voice/history', version)
  const [stt, setStt] = useState(() => localStorage.getItem('life.sttLang') || 'en-IN')
  const [continuous, setContinuous] = useState(() => localStorage.getItem('life.continuous') === 'on')
  const [wake, setWake] = useState(false)
  const [probe, setProbe] = useState('JARVIS, kal mujhe Python aur AI/ML ki study karni hai. Schedule bana do.')
  const [found, setFound] = useState(null)
  const listenAgain = useRef(false)
  const agent = useAgentRun({
    onDone: async (r) => {
      refresh()
      hist.reload()
      if (voiceOn && r.reply) await jv.speak(r.reply)
      if (listenAgain.current) setTimeout(() => voice.listenOnce(), 250)
    },
  })
  const voice = useVoiceCommand({
    onCommand: (c) => c && void agent.go(c, { source: 'voice' }),
    wakeWord: 'jarvis',
    lang: stt,
    handsFree: wake,
    onBargeIn: () => jv.stop(),
    isEcho: jv.isEcho, // its own voice coming back through the speakers is never the user
  })
  listenAgain.current = continuous && !wake

  useEffect(() => {
    localStorage.setItem('life.sttLang', stt)
  }, [stt])
  useEffect(() => {
    localStorage.setItem('life.continuous', continuous ? 'on' : 'off')
  }, [continuous])

  const detect = async (e) => {
    e?.preventDefault()
    try {
      setFound(await api('/api/life/detect-language', { method: 'POST', json: { text: probe } }))
    } catch (err) {
      toast.err(err.message)
    }
  }
  const items = hist.data?.items || []
  return (
    <div className="lfx-page">
      <section className="lfx-voice-hero">
        <picture>
          <source media="(max-width: 820px)" srcSet="/images/life-voice-800.webp" />
          <img src="/images/life-voice.webp" alt="" loading="lazy" decoding="async" />
        </picture>
        <div className="lfx-voice-hero-text">
          <span className="lfx-eyebrow">Voice intelligence · English + हिन्दी + Hinglish</span>
          <h2>Say “Hey JARVIS…”</h2>
          <p>
            {wake
              ? 'Wake word is on: say “JARVIS” then your request, while this page is open.'
              : continuous
                ? 'Continuous conversation: JARVIS listens again after every answer.'
                : 'Tap the microphone and speak. Tap again while JARVIS talks to interrupt.'}
          </p>
        </div>
        <button
          className={`lfx-bigmic${voice.listening ? ' on' : ''}${jv.speaking ? ' speaking' : ''}`}
          onClick={() => {
            jv.unlock()
            if (jv.speaking) jv.stop()
            else if (voice.listening) {
              listenAgain.current = false
              voice.stopListening()
            } else voice.listenOnce()
          }}
          disabled={!voice.sttSupported && !jv.speaking}
          aria-label={jv.speaking ? 'Interrupt JARVIS' : voice.listening ? 'Stop listening' : 'Start talking'}
        >
          {voice.listening ? <MicOff size={40} /> : jv.speaking ? <Volume2 size={40} /> : <Mic size={40} />}
          <span className="lfx-eq" aria-hidden="true">
            {Array.from({ length: 12 }, (_, i) => (
              <i key={i} style={{ '--i': i }} />
            ))}
          </span>
        </button>
        <p className="lfx-voice-live" role="status" aria-live="polite">
          {agent.busy ? 'Thinking…' : voice.listening ? voice.interim || 'Listening…' : jv.speaking ? 'Speaking…' : ' '}
        </p>
      </section>
      {!voice.sttSupported && (
        <p className="lf-note warn">Voice input needs Chrome or Edge. You can still type and hear replies.</p>
      )}
      {voice.error && <p className="lf-note warn">{voice.error}</p>}
      {jv.notice && <p className="lf-note">{jv.notice}</p>}
      {agent.run && <RunCard run={agent.run} onChange={(r) => agent.setRun(r)} compact />}

      <ol className="lfx-pipe" aria-label="Voice pipeline">
        {PIPELINE.map((s) => (
          <li key={s}>{s}</li>
        ))}
      </ol>

      <div className="lfx-two">
        <Section title="Listening" icon={Ear}>
          <div className="lfx-form">
            <label>
              I speak in
              <select value={stt} onChange={(e) => setStt(e.target.value)}>
                <option value="en-IN">English / Hinglish (India)</option>
                <option value="hi-IN">हिन्दी (Hindi)</option>
                <option value="en-GB">English (UK)</option>
                <option value="en-US">English (US)</option>
              </select>
            </label>
            <label className="lfx-check">
              <input type="checkbox" checked={wake} onChange={(e) => setWake(e.target.checked)} /> Wake word “Hey
              JARVIS” (keeps listening while this page is open)
            </label>
            <label className="lfx-check">
              <input type="checkbox" checked={continuous} onChange={(e) => setContinuous(e.target.checked)} />{' '}
              Continuous conversation
            </label>
            <label className="lfx-check">
              <input type="checkbox" checked={voiceOn} onChange={toggleVoice} /> Read-aloud mode (speak every reply)
            </label>
          </div>
          <p className="lfx-fine">
            Browsers only listen while the page is open. A background “Hey JARVIS” listener needs the Windows desktop
            app; on Android, use push-to-talk.
          </p>
        </Section>

        <Section title="Speaking" icon={AudioLines}>
          <div className="lfx-form">
            <label className="wide">
              Male voice
              <select value={prefs.persona} onChange={(e) => void savePrefs({ persona: e.target.value })}>
                {MALE.map(([id, l]) => (
                  <option key={id} value={id}>
                    {l}
                  </option>
                ))}
              </select>
            </label>
            <label>
              Reply language
              <select value={prefs.lang} onChange={(e) => void savePrefs({ lang: e.target.value })}>
                <option value="auto">Auto: English, Hindi voice for हिन्दी</option>
                <option value="en-IN">English (Indian)</option>
                <option value="hi-IN">Hindi (Madhur)</option>
              </select>
            </label>
            <label>
              Speed {prefs.rate > 0 ? `+${prefs.rate}` : prefs.rate}%
              <input
                type="range"
                min="-30"
                max="30"
                step="5"
                value={prefs.rate}
                onChange={(e) => void savePrefs({ rate: Number(e.target.value) })}
              />
            </label>
          </div>
          <div className="lfx-samples" role="group" aria-label="Hear a sample">
            {SAMPLES.map(([l, t]) => (
              <button
                key={l}
                className="btn sm"
                onClick={() => {
                  jv.unlock()
                  void jv.speak(t)
                }}
              >
                <Volume2 size={13} aria-hidden="true" /> {l}
              </button>
            ))}
            <button className="btn sm ghost" onClick={() => jv.stop()} disabled={!jv.speaking}>
              <VolumeX size={13} aria-hidden="true" /> Stop
            </button>
          </div>
        </Section>
      </div>

      <section className="lfx-hinglish">
        <picture>
          <source media="(max-width: 820px)" srcSet="/images/life-voice-hinglish-800.webp" />
          <img src="/images/life-voice-hinglish.webp" alt="" loading="lazy" decoding="async" />
        </picture>
        <form className="lfx-hinglish-body" onSubmit={detect}>
          <h3>
            <Languages size={16} aria-hidden="true" /> Language & intent check
          </h3>
          <p className="lf-sub">Type or paste a command in English, हिन्दी or Hinglish to see how JARVIS reads it.</p>
          <label className="sr-only" htmlFor="lfx-probe">
            Command to check
          </label>
          <textarea id="lfx-probe" rows={2} value={probe} onChange={(e) => setProbe(e.target.value)} maxLength={1000} />
          <div className="lfx-row">
            <button className="btn sm" disabled={!probe.trim()}>
              Detect
            </button>
            <button
              type="button"
              className="btn sm primary"
              onClick={() => {
                jv.unlock()
                void agent.go(probe)
              }}
              disabled={agent.busy || !probe.trim()}
            >
              {agent.busy ? <Loader2 size={13} className="lf-spin" /> : <Repeat size={13} aria-hidden="true" />} Run it
            </button>
          </div>
          {found && (
            <dl className="lfx-found">
              <dt>Language</dt>
              <dd>{found.lang === 'hinglish' ? 'Hinglish' : found.lang === 'hi' ? 'Hindi' : 'English'}</dd>
              <dt>Agent</dt>
              <dd>{found.agent}</dd>
              <dt>Command</dt>
              <dd>{found.command || 'free request (AI answer)'}</dd>
              {found.restricted && (
                <>
                  <dt>Restricted</dt>
                  <dd>{found.restricted}</dd>
                </>
              )}
            </dl>
          )}
        </form>
      </section>

      <Section title="Voice and text history" icon={History}>
        {hist.data && (
          <p className="lf-sub">
            {hist.data.voice} by voice · {hist.data.text} typed ·{' '}
            {Object.entries(hist.data.languages)
              .map(([k, n]) => `${n} ${k === 'hi' ? 'Hindi' : k === 'hinglish' ? 'Hinglish' : 'English'}`)
              .join(' · ')}
          </p>
        )}
        {!items.length ? (
          <Empty>No conversations yet.</Empty>
        ) : (
          <ul className="lfx-convo">
            {items.map((r) => (
              <li key={r.id}>
                <b>
                  {r.source === 'voice' ? <Mic size={12} aria-label="Voice" /> : null} {r.text}
                </b>
                <span>{r.reply}</span>
                <small>
                  {r.agent_name} · {timeAgo(r.created_at)} <StatusBadge status={r.status} />{' '}
                  {r.reply && (
                    <button
                      className="lfx-link"
                      onClick={() => {
                        jv.unlock()
                        void speak(r.reply, true)
                      }}
                    >
                      Read aloud
                    </button>
                  )}
                </small>
              </li>
            ))}
          </ul>
        )}
      </Section>
    </div>
  )
}
