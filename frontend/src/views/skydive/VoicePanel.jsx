// SkyDive's voice settings: who speaks, how loud, how fast, and how it listens.
import { Play } from 'lucide-react'

export const BOOSTS = [
  ['normal', 'Normal'],
  ['loud', 'Loud'],
  ['max', 'Very loud'],
  ['ultra', 'Loudest'],
]
const LANGS = [
  ['en-IN', 'English (India)'],
  ['hi-IN', 'हिन्दी / Hinglish'],
  ['en-US', 'English (US)'],
]
export const voiceName = (label) => String(label || '').replace(/^JARVIS /, '')

export function VoicePanel({ prefs, setVoice, catalog, listen, setListen, lang, setLang, onTest, notice }) {
  return (
    <div className="sd-voice" role="group" aria-label="Voice settings">
      <label>
        Voice
        <select value={prefs.persona} onChange={(e) => setVoice({ persona: e.target.value })}>
          {(catalog?.personas || [{ id: prefs.persona, label: 'Natural' }]).map((p) => (
            <option key={p.id} value={p.id}>
              {voiceName(p.label)}
            </option>
          ))}
        </select>
      </label>
      <label>
        Loudness
        <select value={prefs.boost} onChange={(e) => setVoice({ boost: e.target.value })}>
          {BOOSTS.map(([id, label]) => (
            <option key={id} value={id}>
              {label}
            </option>
          ))}
        </select>
      </label>
      <label>
        Volume {prefs.volume}%
        <input
          type="range"
          min="10"
          max="100"
          step="5"
          value={prefs.volume}
          onChange={(e) => setVoice({ volume: Number(e.target.value) })}
        />
      </label>
      <label>
        Speed {prefs.rate > 0 ? `+${prefs.rate}` : prefs.rate}%
        <input
          type="range"
          min="-20"
          max="40"
          step="4"
          value={prefs.rate}
          onChange={(e) => setVoice({ rate: Number(e.target.value) })}
        />
      </label>
      <label>
        Listening
        <select value={listen} onChange={(e) => setListen(e.target.value)}>
          <option value="push">Only when I press the mic</option>
          <option value="wake">After “Hey SkyDive”</option>
          <option value="always">Always</option>
        </select>
      </label>
      <label>
        I speak
        <select value={lang} onChange={(e) => setLang(e.target.value)}>
          {LANGS.map(([id, label]) => (
            <option key={id} value={id}>
              {label}
            </option>
          ))}
        </select>
      </label>
      <button type="button" className="sd-btn" onClick={onTest}>
        <Play size={15} /> Test voice
      </button>
      {notice && <p className="sd-muted">{notice}</p>}
      <p className="sd-muted">
        Voice input uses your browser’s speech recognition, which may send the sound to the browser maker’s servers. The
        mic is off between requests in “Only when I press the mic”.
      </p>
    </div>
  )
}
