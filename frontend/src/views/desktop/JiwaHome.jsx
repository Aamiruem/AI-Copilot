// The parts of Jiwa's window that only show things: the logo, the wave, the side rail and the Voice tab.
import { AppWindow, Clock, House, Link2, ListChecks, Mic, PanelTop, Settings2 } from 'lucide-react'
import { SPOKEN } from './jiwaVoice'

const TABS = [
  ['home', 'Home', House],
  ['voice', 'Voice', Mic],
  ['models', 'Connections', Link2],
  ['tasks', 'Tasks', ListChecks],
  ['history', 'Activity', Clock],
  ['apps', 'Apps', AppWindow],
]
const THEMES = [
  ['light', 'Light'],
  ['dark', 'Dark'],
  ['system', 'Auto'],
]

export function Logo() {
  return (
    <svg viewBox="0 0 32 32" width={27} height={27} aria-hidden="true">
      <path fill="currentColor" d="M1 27 13 4Q16 -1 19 4L31 27 17 21 10 25 16 11 7 27Z" />
      <circle fill="currentColor" cx="16" cy="27" r="2" />
    </svg>
  )
}

export function Wave({ on }) {
  return (
    <div className={`jw-wave ${on ? 'active' : ''}`} aria-hidden="true">
      <b />
      <b />
      <b />
      <b />
      <b />
    </div>
  )
}

/** `bar`: true or false when Jiwa says whether its floating bar is on screen, null when it cannot. */
export function Rail({ tab, setTab, working, bar, onBar, busy, theme, setTheme }) {
  return (
    <aside className="jw-rail">
      <strong className="jw-brand">
        <Logo /> Jiwa
      </strong>
      <nav aria-label="Jiwa">
        {TABS.map(([id, label, Icon]) => (
          <button
            key={id}
            type="button"
            className={tab === id ? 'selected' : ''}
            aria-current={tab === id ? 'page' : undefined}
            onClick={() => setTab(id)}
          >
            <Icon size={19} strokeWidth={1.7} aria-hidden="true" />
            {label}
            {id === 'history' && working > 0 && <em aria-hidden="true">{working}</em>}
          </button>
        ))}
      </nav>
      <div className="jw-push" />
      <button type="button" onClick={onBar} disabled={busy} aria-pressed={bar ?? undefined}>
        <PanelTop size={19} strokeWidth={1.7} aria-hidden="true" />
        Floating bar
        {bar != null && <span className="jw-switch" aria-hidden="true" />}
      </button>
      <button
        type="button"
        className={tab === 'settings' ? 'selected' : ''}
        aria-current={tab === 'settings' ? 'page' : undefined}
        onClick={() => setTab('settings')}
      >
        <Settings2 size={19} strokeWidth={1.7} aria-hidden="true" />
        Settings
      </button>
      <div className="jw-theme" role="group" aria-label="Theme">
        {THEMES.map(([id, label]) => (
          <button key={id} type="button" aria-pressed={theme === id} onClick={() => setTheme(id)}>
            {label}
          </button>
        ))}
      </div>
    </aside>
  )
}

export function VoiceTab({ listen, setListen, aloud, setAloud, supported, error, onSay }) {
  return (
    <section className="jw-section">
      <h1>Voice</h1>
      <p>Speak in Hindi, English or Hinglish. The page itself works by voice too.</p>
      <article>
        <h3>How Jiwa listens</h3>
        <label className="jw-field">
          Microphone
          <select value={listen} onChange={(e) => setListen(e.target.value)} disabled={!supported}>
            <option value="push">Only when I press the microphone</option>
            <option value="wake">After “Hey Jiwa”</option>
            <option value="always">Always, no wake word</option>
          </select>
        </label>
        {!supported && <p className="jw-warn">Voice input needs Chrome or Edge.</p>}
        {error && <p className="jw-warn">{error}</p>}
        <p>
          After “Hey Jiwa” you can go on for 10 seconds without saying it again. Your browser turns speech into text,
          and may use its maker’s servers for that. Keep this page open while you use it.
        </p>
        <label className="jd-check">
          <input type="checkbox" checked={aloud} onChange={(e) => setAloud(e.target.checked)} />
          Speak the replies
        </label>
      </article>
      <article>
        <h3>What you can say</h3>
        <p>Press one to try it.</p>
        <dl className="jw-says">
          {SPOKEN.map(([title, list]) => (
            <div key={title}>
              <dt>{title}</dt>
              <dd>
                {list.map((x) => (
                  <button key={x} type="button" onClick={() => onSay(x)}>
                    {x}
                  </button>
                ))}
              </dd>
            </div>
          ))}
        </dl>
      </article>
    </section>
  )
}
