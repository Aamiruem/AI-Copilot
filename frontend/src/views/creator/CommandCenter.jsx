// The master control map: the twenty sections of the content-agency brief, each linked to where it lives in the
// app and labelled with its true state (GET /api/creator/command). "Partial" and "Needs setup" say exactly what is
// missing; nothing is shown as working when it is not.
import { CircleAlert, CircleCheck, CircleDashed, CircleMinus, OctagonX, Wand2 } from 'lucide-react'
import { useEffect, useState } from 'react'
import { api } from '../../lib/api'

const STATE = {
  ready: ['Ready', CircleCheck],
  partial: ['Partial', CircleDashed],
  setup: ['Needs setup', CircleAlert],
  unavailable: ['Unavailable', CircleMinus],
  stopped: ['Stopped', OctagonX],
}

export function CommandCenter({ refreshKey, onTab, go }) {
  const [c, setC] = useState(null)
  useEffect(() => {
    let alive = true
    api('/api/creator/command')
      .then((r) => alive && setC(r))
      .catch(() => {})
    return () => {
      alive = false
    }
  }, [refreshKey])
  if (!c) return null
  const counts = c.sections.reduce((m, s) => ({ ...m, [s.state]: (m[s.state] || 0) + 1 }), {})
  return (
    <section className="cs-card" aria-label="Command center">
      <div className="cs-sec-head">
        <h3>Command center · {c.sections.length} sections</h3>
        <span className="cs-dim">
          {Object.entries(counts)
            .map(([k, n]) => `${n} ${STATE[k][0].toLowerCase()}`)
            .join(' · ')}
        </span>
      </div>
      {!c.setup_done && (
        <div className="cs-banner" role="note">
          <Wand2 size={15} aria-hidden="true" /> Guided setup has not been run: answer 13 quick questions so every agent
          works from your brand, audience, cadence and publishing rules.{' '}
          <button className="btn primary sm" onClick={() => onTab('setup')}>
            Start guided setup
          </button>
        </div>
      )}
      <ul className="cs-cc">
        {c.sections.map((s, i) => {
          const [label, Icon] = STATE[s.state] || STATE.partial
          return (
            <li key={s.id}>
              <button
                className={`cs-cc-item ${s.state}`}
                onClick={() => (s.tab ? onTab(s.tab) : go?.(s.view))}
                title={s.detail}
              >
                <span className="cs-cc-num" aria-hidden="true">
                  {String(i + 1).padStart(2, '0')}
                </span>
                <span className="cs-cc-main">
                  <b>{s.label}</b>
                  <small>{s.detail}</small>
                </span>
                <span className={`cs-cc-state ${s.state}`}>
                  <Icon size={13} aria-hidden="true" /> {label}
                </span>
              </button>
            </li>
          )
        })}
      </ul>
    </section>
  )
}
