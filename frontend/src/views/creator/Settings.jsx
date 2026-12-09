// Channel identity: what the scans search for and how the agents write and sound. The niche and pillars are fed to
// YouTube's search suggestions, so they work best as short search phrases.
import { Save, UserRound, Wand2 } from 'lucide-react'
import { useState } from 'react'
import { api } from '../../lib/api'
import { toast } from '../../lib/toast'
import { Systems } from './Overview'
import { LANGS } from './shared'

const VOICES = [
  ['professional', 'Professional (British)'],
  ['deep', 'Deep'],
  ['natural', 'Natural (Indian English)'],
  ['command', 'Command'],
  ['calm', 'Calm'],
]

/** The AI & technology creator identity from the JARVIS 2.0 brief, as a starting point you can change. */
export const AI_TECH_PRESET = {
  niche: 'AI tools',
  pillars: 'AI agents, Python machine learning, AI tools tutorials, tech news explained',
  audience: 'Students, developers and creators in India learning AI and technology',
  instagram_niche: 'AI tools, tech tips and quick tutorials as Reels',
  brand_style: 'Dark futuristic look, cyan and blue accents, clean tech visuals',
  tone: 'Clear, practical and energetic, no hype',
  language: 'hinglish',
  voice: 'deep',
}

export function Settings({ profile, status, onSaved, onSetup }) {
  const [f, setF] = useState({ ...profile, pillars: profile.pillars.join(', ') })
  const [busy, setBusy] = useState(false)
  const set = (k) => (e) => setF({ ...f, [k]: e.target.type === 'checkbox' ? e.target.checked : e.target.value })
  const pillars = f.pillars
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean)
  const submit = async (thenScan) => {
    setBusy(true)
    try {
      const p = await api('/api/creator/profile', {
        method: 'PUT',
        json: {
          niche: f.niche,
          audience: f.audience,
          pillars,
          channel_url: f.channel_url,
          language: f.language,
          region: f.region,
          tone: f.tone,
          address_as: f.address_as,
          voice: f.voice,
          daily: f.daily,
          instagram_niche: f.instagram_niche || '',
          brand_style: f.brand_style || '',
        },
      })
      toast.ok('Channel settings saved')
      onSaved(p, thenScan)
    } catch (e) {
      toast.err(e)
    } finally {
      setBusy(false)
    }
  }
  return (
    <div className="cs-col">
      <form
        className="cs-card cs-settings"
        onSubmit={(e) => {
          e.preventDefault()
          submit(!profile.configured)
        }}
      >
        <div className="cs-sec-head">
          <p className="cs-intro">
            {profile.configured
              ? 'Your creator identity. Scans search your niche and first two pillars; the agents write in your tone and language.'
              : "Tell me what your channel is about. I'll find topics people search for, score them, and prepare complete packages for the ones you pick."}
          </p>
          <div className="cs-row">
            {onSetup && (
              <button type="button" className="btn sm" onClick={onSetup}>
                <Wand2 size={14} aria-hidden="true" /> Guided setup
              </button>
            )}
            <button type="button" className="btn ghost sm" onClick={() => setF({ ...f, ...AI_TECH_PRESET })}>
              <UserRound size={14} aria-hidden="true" /> Use the AI & technology identity
            </button>
          </div>
        </div>
        <div className="cs-grid">
          <label className="cs-field">
            <span>YouTube niche * (a short search phrase)</span>
            <input required value={f.niche} onChange={set('niche')} maxLength={200} placeholder="AI tools" />
          </label>
          <label className="cs-field">
            <span>Content pillars (comma separated; the first two are scanned too)</span>
            <input value={f.pillars} onChange={set('pillars')} placeholder="AI agents, Python machine learning" />
          </label>
          <label className="cs-field">
            <span>Instagram niche</span>
            <input
              value={f.instagram_niche || ''}
              onChange={set('instagram_niche')}
              maxLength={300}
              placeholder="AI tools and quick tech tips as Reels"
            />
          </label>
          <label className="cs-field">
            <span>Audience</span>
            <input
              value={f.audience}
              onChange={set('audience')}
              maxLength={500}
              placeholder="students and developers learning AI"
            />
          </label>
          <label className="cs-field">
            <span>Brand style (thumbnails and videos)</span>
            <input
              value={f.brand_style || ''}
              onChange={set('brand_style')}
              maxLength={300}
              placeholder="dark futuristic, cyan and blue"
            />
          </label>
          <label className="cs-field">
            <span>Tone</span>
            <input value={f.tone} onChange={set('tone')} maxLength={200} placeholder="clear, practical, no hype" />
          </label>
          <label className="cs-field">
            <span>Default language</span>
            <select value={f.language} onChange={set('language')}>
              {LANGS.map(([v, l]) => (
                <option key={v} value={v}>
                  {l}
                </option>
              ))}
            </select>
          </label>
          <label className="cs-field">
            <span>Voiceover voice</span>
            <select value={f.voice} onChange={set('voice')}>
              {VOICES.map(([v, l]) => (
                <option key={v} value={v}>
                  {l}
                </option>
              ))}
            </select>
          </label>
          <label className="cs-field">
            <span>Channel URL</span>
            <input
              type="url"
              value={f.channel_url}
              onChange={set('channel_url')}
              placeholder="https://www.youtube.com/@yourchannel"
            />
          </label>
          <label className="cs-field">
            <span>Search region (2 letters)</span>
            <input value={f.region} onChange={set('region')} maxLength={2} pattern="[A-Za-z]{2}" />
          </label>
          <label className="cs-field">
            <span>Address me as</span>
            <input value={f.address_as} onChange={set('address_as')} maxLength={40} />
          </label>
        </div>
        {pillars.some((p) => p.length > 60) && (
          <p className="cs-dim">Pillars over 60 characters are not scanned: keep them short search phrases.</p>
        )}
        <label className="cs-check">
          <input type="checkbox" checked={f.daily} onChange={set('daily')} /> Send me a daily opportunity report
        </label>
        <div className="cs-row">
          <button className="btn primary" disabled={busy || !f.niche.trim()}>
            <Save size={15} aria-hidden="true" />{' '}
            {busy ? 'Saving…' : profile.configured ? 'Save' : 'Save and find opportunities'}
          </button>
        </div>
      </form>
      <Systems status={status} />
    </div>
  )
}
