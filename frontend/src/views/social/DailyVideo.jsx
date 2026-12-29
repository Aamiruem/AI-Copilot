import { Clapperboard, Loader2, Save, Sparkles } from 'lucide-react'
import { useState } from 'react'
import { api } from '../../lib/api'
import { toast } from '../../lib/toast'
import { PlatformMark, useSocialRef } from './shared'
import { LENGTHS } from './videoShared'

export const savePlan = (video_plan) => api('/api/social/settings', { method: 'PUT', json: { video_plan } })

export async function makeDailyVideo(topic = '') {
  const v = await api('/api/social/videos/daily', { method: 'POST', json: { topic } })
  toast.ok('Making a video now: script, voice, captions, then your posts')
  return v
}

/** What happens to the daily video once it is made, in plain words. */
export function modeText(mode) {
  if (mode === 'autopilot') return 'It is posted by itself. Anything sensitive still waits for you.'
  if (mode === 'semi') return 'It is posted by itself if “educational” is one of your automatic categories.'
  return 'It waits for your approval, then goes out in the next free slot.'
}

/** Every setting of the automatic daily video. Saves only the video plan, so the topic queue is never overwritten
 *  by an older copy of the other settings. */
export function DailyVideoForm({ settings, onSaved }) {
  const ref = useSocialRef()
  const [plan, setPlan] = useState({ ...settings.video_plan, topics: settings.video_plan.topics.join('\n') })
  const [busy, setBusy] = useState('')
  const set = (patch) => setPlan((p) => ({ ...p, ...patch }))
  const platforms = (ref?.platforms || []).filter((p) => p.video && p.id !== 'sandbox')

  const save = async () => {
    setBusy('save')
    try {
      const s = await savePlan({ ...plan, topics: plan.topics.split('\n').filter((t) => t.trim()) })
      onSaved(s)
      toast.ok(s.video_plan.enabled ? `Daily video is on, every day at ${s.video_plan.time}` : 'Daily video is off')
    } catch (e) {
      toast.err(e)
    } finally {
      setBusy('')
    }
  }
  const now = async () => {
    setBusy('now')
    try {
      await makeDailyVideo()
    } catch (e) {
      toast.err(e)
    } finally {
      setBusy('')
    }
  }
  return (
    <section className="panel stack">
      <div className="panel-head">
        <h3>
          <Clapperboard size={15} /> Daily video
        </h3>
        <label className="switch big">
          <input
            type="checkbox"
            role="switch"
            checked={plan.enabled}
            onChange={(e) => set({ enabled: e.target.checked })}
          />
          {plan.enabled ? 'On' : 'Off'}
        </label>
      </div>
      <p className="small muted">
        Every day the studio picks a topic, writes the script, records the voice, adds captions and prepares a post for
        each platform. {modeText(settings.mode)}
      </p>
      <div className="form-grid three">
        <label className="field">
          Make it at
          <input type="time" value={plan.time} onChange={(e) => set({ time: e.target.value })} />
        </label>
        <label className="field">
          Language
          <select value={plan.language} onChange={(e) => set({ language: e.target.value })}>
            <option value="en">English</option>
            <option value="hi">Hindi</option>
            <option value="hinglish">Hinglish</option>
          </select>
        </label>
        <label className="field">
          Voice
          <select value={plan.voice} onChange={(e) => set({ voice: e.target.value })}>
            <option value="female">Female voice</option>
            <option value="male">Male voice</option>
            <option value="none">No voice, captions only</option>
          </select>
        </label>
        <label className="field">
          Shape
          <select value={plan.format} onChange={(e) => set({ format: e.target.value })}>
            <option value="vertical">Vertical 9:16 (Reels, Shorts)</option>
            <option value="square">Square 1:1</option>
            <option value="wide">Wide 16:9</option>
          </select>
        </label>
        <label className="field">
          Length
          <select value={plan.seconds} onChange={(e) => set({ seconds: Number(e.target.value) })}>
            {!LENGTHS.some(([n]) => n === plan.seconds) && <option value={plan.seconds}>{plan.seconds} s</option>}
            {LENGTHS.map(([n, label]) => (
              <option key={n} value={n}>
                {label}
              </option>
            ))}
          </select>
        </label>
      </div>
      <div className="stack" style={{ gap: 6 }}>
        <span className="small">Post to {plan.platforms.length === 0 && <b>every connected platform</b>}</span>
        <div className="pf-picker">
          {platforms.map((p) => {
            const on = plan.platforms.includes(p.id)
            return (
              <button
                key={p.id}
                type="button"
                className={`pf-toggle${on ? ' on' : ''}`}
                aria-pressed={on}
                onClick={() =>
                  set({ platforms: on ? plan.platforms.filter((x) => x !== p.id) : [...plan.platforms, p.id] })
                }
              >
                <PlatformMark id={p.id} size={20} /> {p.name}
              </button>
            )
          })}
        </div>
      </div>
      <label className="field">
        Topic queue, one per line (used from the top; when it is empty the AI picks from your content pillars)
        <textarea
          rows={5}
          value={plan.topics}
          placeholder={'Why your API needs a timeout\n3 signs your business is ready for an AI chatbot'}
          onChange={(e) => set({ topics: e.target.value })}
        />
      </label>
      <div className="row wrap" style={{ gap: 8 }}>
        <button className="btn primary" disabled={!!busy} onClick={save}>
          {busy === 'save' ? <Loader2 size={15} className="spin" /> : <Save size={15} />} Save daily video
        </button>
        <button className="btn" disabled={!!busy} onClick={now}>
          {busy === 'now' ? <Loader2 size={15} className="spin" /> : <Sparkles size={15} />} Make one now
        </button>
      </div>
    </section>
  )
}
