// Opportunities: topics from YouTube's own search suggestions, scored on 8 criteria from public signals. Every
// criterion says whether it was measured, estimated or had no data; starting one hands it to the agents.
import { ExternalLink, Loader2, Radar, Rocket, Sparkles, Volume2 } from 'lucide-react'
import { useState } from 'react'
import { timeAgo } from '../../lib/agents'
import { LANGS, pct } from './shared'

const CRITERIA = [
  ['audience_demand', 'Audience demand'],
  ['search_interest', 'Search interest'],
  ['competition', 'Competition (low is good)'],
  ['growth_potential', 'Growth potential'],
  ['audience_relevance', 'Audience relevance'],
  ['channel_relevance', 'Channel relevance'],
  ['originality', 'Originality'],
  ['production_difficulty', 'Ease of production'],
]
const BASIS = { measured: 'Measured', estimate: 'Estimate', unknown: 'No data' }

export function Opportunities({ profile, status, report, scanning, starting, onScan, onStart }) {
  const [niche, setNiche] = useState('')
  const [language, setLanguage] = useState(profile.language || 'en')
  const [full, setFull] = useState(true)
  const opps = report?.opportunities || []
  const llm = status.llm.available
  const speak = () => {
    if (!window.speechSynthesis || !report) return
    window.speechSynthesis.cancel()
    window.speechSynthesis.speak(new SpeechSynthesisUtterance(report.text))
  }
  const seeds = [profile.niche, ...profile.pillars.filter((p) => p.length <= 60).slice(0, 2)].filter(Boolean)
  return (
    <div className="cs-col">
      <form
        className="cs-scan cs-card"
        onSubmit={(e) => {
          e.preventDefault()
          onScan(niche.trim())
        }}
      >
        <label htmlFor="cs-niche">Scan a topic, or leave empty to scan your channel</label>
        <div className="cs-row">
          <input
            id="cs-niche"
            value={niche}
            onChange={(e) => setNiche(e.target.value)}
            placeholder={seeds.length ? `Your channel: ${seeds.join(' · ')}` : 'e.g. AI tools, python machine learning'}
            maxLength={200}
          />
          <button className="btn primary" disabled={scanning || (!niche.trim() && !profile.niche)}>
            {scanning ? <Loader2 size={15} className="cs-spin" aria-hidden="true" /> : <Radar size={15} />}
            {scanning ? 'Scanning…' : 'Find opportunities'}
          </button>
        </div>
        <p className="cs-dim">
          Topics come from YouTube&apos;s search suggestions; demand and growth from Wikipedia page views
          {status.sources.find((s) => s.id === 'youtube_api')?.connected
            ? '; competition from the YouTube Data API.'
            : '. Competition needs a YouTube Data API key, so it shows as No data.'}
        </p>
      </form>

      {!report && !scanning && <p className="cs-dim">No scan yet. Press Find opportunities.</p>}
      {report && (
        <section className="cs-card cs-report" aria-label="Opportunity report">
          <div className="cs-report-head">
            <h2>
              <Sparkles size={16} aria-hidden="true" /> Report · {report.niche}
            </h2>
            <span className="cs-dim">
              {report.origin === 'daily' ? 'Daily scan' : 'Scan'} {timeAgo(report.created_at)}
            </span>
            {'speechSynthesis' in window && (
              <button className="btn ghost sm" onClick={speak}>
                <Volume2 size={14} aria-hidden="true" /> Read aloud
              </button>
            )}
          </div>
          <p className="cs-report-text">{report.text.split('\n')[0]}</p>
          {report.notes?.length > 0 && (
            <ul className="cs-notes">
              {report.notes.map((n) => (
                <li key={n}>{n}</li>
              ))}
            </ul>
          )}
        </section>
      )}

      {opps.length > 0 && (
        <div className="cs-card cs-startbar" role="group" aria-label="How to prepare the package">
          <span className="cs-dim">Prepare packages in</span>
          <select aria-label="Language" value={language} onChange={(e) => setLanguage(e.target.value)}>
            {LANGS.map(([v, l]) => (
              <option key={v} value={v}>
                {l}
              </option>
            ))}
          </select>
          <label className="cs-check">
            <input type="checkbox" checked={full} onChange={(e) => setFull(e.target.checked)} /> Full production
            (voiceover, thumbnail, 1080p video and 9:16 Short)
          </label>
        </div>
      )}

      <ol className="cs-opps">
        {opps.map((o, i) => (
          <li key={o.topic} className="cs-card cs-opp">
            <div className="cs-opp-head">
              <span className="cs-rank">{i + 1}</span>
              <div className="cs-opp-title">
                <h3>{o.topic}</h3>
                <p className="cs-dim">{o.format}</p>
              </div>
              <div className="cs-score" aria-label={`Score ${o.score} out of 100`}>
                <b>{o.score}</b>
                <small>/100</small>
                <em className={`cs-conf ${o.confidence_label}`}>{o.confidence_label} confidence</em>
              </div>
            </div>
            <Facts s={o.signals} />
            <Criteria criteria={o.criteria} />
            <div className="cs-row cs-opp-actions">
              <button
                className="btn primary"
                disabled={Boolean(starting) || !llm}
                title={llm ? '' : 'Needs a language model (LLM_PROVIDER)'}
                onClick={() => onStart({ topic: o.topic, report_id: report.id, language, full })}
              >
                {starting === o.topic ? <Loader2 size={15} className="cs-spin" /> : <Rocket size={15} />}
                {starting === o.topic ? 'Starting the agents…' : 'Prepare this'}
              </button>
              {o.sources.map((s) => (
                <a key={s.url} className="btn ghost" href={s.url} target="_blank" rel="noreferrer">
                  <ExternalLink size={14} aria-hidden="true" /> {s.title}
                </a>
              ))}
            </div>
          </li>
        ))}
      </ol>
      {opps.length > 0 && (
        <p className="cs-dim">
          Scores rank these ideas against each other. They are built from public signals and are not a promise of views.
        </p>
      )}
    </div>
  )
}

function Facts({ s }) {
  const facts = [
    s.views_per_day != null && [
      'Wikipedia views/day',
      s.views_per_day.toLocaleString(),
      s.wiki_article && `“${s.wiki_article}”`,
    ],
    s.growth != null && ['30-day change', pct(s.growth)],
    s.suggestions != null && ['Longer searches', s.suggestions],
    s.recent_uploads != null && ['Uploads, last 30 days', s.recent_uploads.toLocaleString()],
  ].filter(Boolean)
  if (!facts.length) return null
  return (
    <dl className="cs-facts">
      {facts.map(([k, v, hint]) => (
        <div key={k} title={hint || undefined}>
          <dt>{k}</dt>
          <dd>{v}</dd>
        </div>
      ))}
    </dl>
  )
}

function Criteria({ criteria }) {
  return (
    <table className="cs-crit">
      <caption className="sr-only">Score breakdown</caption>
      <tbody>
        {CRITERIA.map(([k, label]) => {
          const c = criteria[k]
          if (!c) return null
          return (
            <tr key={k} className={c.basis}>
              <th scope="row">{label}</th>
              <td className="cs-bar-cell">
                <span className="cs-bar" aria-hidden="true">
                  <i style={{ width: `${c.score ?? 0}%` }} />
                </span>
              </td>
              <td className="num">{c.score ?? '—'}</td>
              <td>
                <span className={`cs-basis ${c.basis}`}>{BASIS[c.basis]}</span>
              </td>
              <td className="cs-note">{c.note}</td>
            </tr>
          )
        })}
      </tbody>
    </table>
  )
}
