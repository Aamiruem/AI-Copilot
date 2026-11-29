import { Bot, Loader2, Palette, Save, ShieldCheck } from 'lucide-react'
import { useEffect, useState } from 'react'
import { PageHeader } from '../../components/PageHeader'
import { api } from '../../lib/api'
import { toast } from '../../lib/toast'
import { PlatformName, toList, useSocialRef } from './shared'

const MODES = [
  ['approval', 'Approval', 'Every post waits for you. Recommended to start.'],
  ['semi', 'Semi-automatic', 'Posts in the categories you choose go out on their own; everything else waits for you.'],
  ['autopilot', 'Autopilot', 'Routine posts are approved and scheduled automatically.'],
]
const LISTS = [
  ['roles', 'Professional roles'],
  ['goals', 'Goals'],
  ['pillars', 'Content pillars (topics you post about)'],
  ['services', 'Services you actually offer'],
  ['avoid', 'Never post about'],
  ['hashtags', 'Brand hashtags'],
]
const COLORS = [
  ['primary', 'Primary'],
  ['secondary', 'Secondary'],
  ['accent', 'Accent'],
  ['background', 'Background'],
  ['text', 'Text'],
]

/** Brand profile (the only facts the AI may use) and the automation rules. */
export function SocialSettings() {
  const ref = useSocialRef()
  const [brand, setBrand] = useState(null)
  const [s, setS] = useState(null)
  const [busy, setBusy] = useState('')
  useEffect(() => {
    api('/api/social/brand')
      .then((b) =>
        setBrand({
          ...b,
          ...Object.fromEntries(LISTS.map(([k]) => [k, b[k].join('\n')])),
          linksText: Object.entries(b.links)
            .map(([k, v]) => `${k}: ${v}`)
            .join('\n'),
        }),
      )
      .catch((e) => toast.err(e))
    api('/api/social/settings')
      .then(setS)
      .catch((e) => toast.err(e))
  }, [])

  const saveBrand = async () => {
    setBusy('brand')
    try {
      const links = Object.fromEntries(
        brand.linksText
          .split('\n')
          .map((line) => {
            const i = line.indexOf(':')
            return [line.slice(0, i).trim(), line.slice(i + 1).trim()]
          })
          .filter(([k, v]) => k && v),
      )
      const body = {
        ...Object.fromEntries(
          ['person_name', 'company', 'tagline', 'website', 'voice', 'audience', 'facts', 'cta', 'logo_text'].map(
            (k) => [k, brand[k] || ''],
          ),
        ),
        ...Object.fromEntries(
          LISTS.map(([k]) => [
            k,
            brand[k]
              .split('\n')
              .map((x) => x.trim())
              .filter(Boolean),
          ]),
        ),
        links,
        colors: brand.colors,
      }
      await api('/api/social/brand', { method: 'PUT', json: body })
      toast.ok('Brand saved — new posts and graphics use it')
    } catch (e) {
      toast.err(e)
    } finally {
      setBusy('')
    }
  }
  const saveSettings = async () => {
    setBusy('settings')
    try {
      setS(await api('/api/social/settings', { method: 'PUT', json: s }))
      toast.ok('Automation settings saved')
    } catch (e) {
      toast.err(e)
    } finally {
      setBusy('')
    }
  }
  const platforms = (ref?.platforms || []).filter((p) => p.id !== 'sandbox')
  const set = (k) => (e) => setBrand({ ...brand, [k]: e.target.value })
  return (
    <div className="page">
      <PageHeader id="social-settings" />
      {s && (
        <section className="panel stack">
          <h3>
            <Bot size={15} /> Automation
          </h3>
          <div className="mode-cards" role="radiogroup" aria-label="Operating mode">
            {MODES.map(([id, label, text]) => (
              <button
                key={id}
                role="radio"
                aria-checked={s.mode === id}
                className={`mode-card${s.mode === id ? ' on' : ''}`}
                onClick={() => setS({ ...s, mode: id })}
              >
                <b>{label}</b>
                <small>{text}</small>
              </button>
            ))}
          </div>
          <p className="small">
            <ShieldCheck size={13} /> In every mode, posts that mention prices, guarantees, achievements or clients,
            politics or religion, personal contact details or news always wait for your approval.
          </p>
          {s.mode === 'semi' && (
            <div className="row wrap" style={{ gap: 6 }}>
              <span className="small">Publish automatically:</span>
              {(ref?.categories || []).map((c) => (
                <label key={c} className="chip-check">
                  <input
                    type="checkbox"
                    checked={s.auto_categories.includes(c)}
                    onChange={(e) =>
                      setS({
                        ...s,
                        auto_categories: e.target.checked
                          ? [...s.auto_categories, c]
                          : s.auto_categories.filter((x) => x !== c),
                      })
                    }
                  />
                  {c}
                </label>
              ))}
            </div>
          )}
          <div className="form-grid">
            <label className="switch">
              <input
                type="checkbox"
                checked={s.autopilot_enabled}
                onChange={(e) => setS({ ...s, autopilot_enabled: e.target.checked })}
              />
              Daily autopilot: research, write, design and schedule
            </label>
            <label className="field">
              Autopilot runs at (your time)
              <input
                type="time"
                value={s.autopilot_time}
                onChange={(e) => setS({ ...s, autopilot_time: e.target.value })}
              />
            </label>
            <label className="field">
              Ideas per autopilot run
              <input
                type="number"
                min={1}
                max={5}
                value={s.autopilot_ideas}
                onChange={(e) => setS({ ...s, autopilot_ideas: Number(e.target.value) })}
              />
            </label>
            <label className="field">
              Your time zone (minutes from UTC; India = 330)
              <input
                type="number"
                value={s.utc_offset_minutes}
                onChange={(e) => setS({ ...s, utc_offset_minutes: Number(e.target.value) })}
              />
            </label>
            <label className="field">
              Minimum gap between posts on one account (minutes)
              <input
                type="number"
                min={0}
                value={s.min_gap_minutes}
                onChange={(e) => setS({ ...s, min_gap_minutes: Number(e.target.value) })}
              />
            </label>
            <label className="switch">
              <input
                type="checkbox"
                checked={s.utm_tracking}
                onChange={(e) => setS({ ...s, utm_tracking: e.target.checked })}
              />
              Add UTM tags to links (see which platform sends website visitors)
            </label>
          </div>
          <h4>Posting plan per platform</h4>
          <div className="table-wrap">
            <table className="table compact">
              <thead>
                <tr>
                  <th>Platform</th>
                  <th>Posts per week (a guide, not a quota)</th>
                  <th>Posting times (comma-separated, your time)</th>
                </tr>
              </thead>
              <tbody>
                {platforms.map((p) => (
                  <tr key={p.id}>
                    <td>
                      <PlatformName id={p.id} name={p.name} size={18} />
                    </td>
                    <td>
                      <input
                        type="number"
                        min={0}
                        max={50}
                        aria-label={`${p.name} posts per week`}
                        value={s.frequency[p.id] ?? 0}
                        onChange={(e) => setS({ ...s, frequency: { ...s.frequency, [p.id]: Number(e.target.value) } })}
                      />
                    </td>
                    <td>
                      <input
                        aria-label={`${p.name} posting times`}
                        defaultValue={(s.posting_times[p.id] || p.times).join(', ')}
                        onBlur={(e) =>
                          setS({ ...s, posting_times: { ...s.posting_times, [p.id]: toList(e.target.value) } })
                        }
                      />
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <p className="muted small">
            Failed posts are retried automatically at most {s.max_retries} times, and only when retrying is safe. The
            scheduler checks every {s.worker_seconds || 'n/a'} seconds.
          </p>
          <button
            className="btn primary"
            style={{ alignSelf: 'flex-start' }}
            disabled={busy === 'settings'}
            onClick={saveSettings}
          >
            {busy === 'settings' ? <Loader2 size={15} className="spin" /> : <Save size={15} />} Save automation
          </button>
        </section>
      )}

      {brand && (
        <section className="panel stack">
          <h3>
            <Palette size={15} /> Brand
          </h3>
          <p className="small muted">
            The AI writes only from what is here. It never invents achievements, clients, testimonials, awards, revenue
            or certifications — add real ones under “Verified facts” if you want them mentioned.
          </p>
          <div className="form-grid">
            <label className="field">
              Your name
              <input value={brand.person_name} onChange={set('person_name')} />
            </label>
            <label className="field">
              Company / brand
              <input value={brand.company} onChange={set('company')} />
            </label>
            <label className="field">
              Tagline
              <input value={brand.tagline} onChange={set('tagline')} />
            </label>
            <label className="field">
              Website
              <input value={brand.website} onChange={set('website')} />
            </label>
            <label className="field full">
              Voice
              <input value={brand.voice} onChange={set('voice')} />
            </label>
            <label className="field full">
              Audience
              <input value={brand.audience} onChange={set('audience')} />
            </label>
            <label className="field full">
              Verified facts the AI may mention (projects, results, certifications — only true ones)
              <textarea rows={3} value={brand.facts} onChange={set('facts')} />
            </label>
            {LISTS.map(([k, label]) => (
              <label key={k} className="field">
                {label} — one per line
                <textarea rows={4} value={brand[k]} onChange={set(k)} />
              </label>
            ))}
            <label className="field">
              Links — "Label: URL", one per line
              <textarea rows={4} value={brand.linksText} onChange={set('linksText')} />
            </label>
            <label className="field">
              Call to action
              <input value={brand.cta} onChange={set('cta')} />
            </label>
            <label className="field">
              Logo letters (up to 3, used on graphics)
              <input maxLength={3} value={brand.logo_text} onChange={set('logo_text')} />
            </label>
            <div className="field full">
              Brand colours (used on every graphic)
              <div className="row wrap" style={{ gap: 12 }}>
                {COLORS.map(([k, label]) => (
                  <label key={k} className="color-pick">
                    <input
                      type="color"
                      value={brand.colors[k]}
                      onChange={(e) => setBrand({ ...brand, colors: { ...brand.colors, [k]: e.target.value } })}
                    />
                    <span>
                      {label}
                      <small>{brand.colors[k]}</small>
                    </span>
                  </label>
                ))}
              </div>
            </div>
          </div>
          <button
            className="btn primary"
            style={{ alignSelf: 'flex-start' }}
            disabled={busy === 'brand'}
            onClick={saveBrand}
          >
            {busy === 'brand' ? <Loader2 size={15} className="spin" /> : <Save size={15} />} Save brand
          </button>
        </section>
      )}
    </div>
  )
}
