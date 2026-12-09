// Guided setup: the content-agency consultant. One question at a time, each with a recommended answer and why;
// answers are kept in this browser until you save, then written to the creator profile, the Social brand (name,
// colors) and Social posting frequency (POST /api/creator/setup). A publishing policy is never switched on here:
// its limits are confirmed separately in the Publishing tab.
import {
  ArrowLeft,
  ArrowRight,
  Check,
  CheckCircle2,
  Loader2,
  MessageCircleQuestion,
  Pencil,
  Radar,
  ShieldCheck,
  Sparkles,
  Volume2,
  VolumeX,
} from 'lucide-react'
import { useEffect, useMemo, useState } from 'react'
import { api } from '../../lib/api'
import { toast } from '../../lib/toast'

const DRAFT_KEY = 'creator.setup.draft'

const NICHES = {
  ai: {
    label: 'AI, ML, technology and education',
    niche: 'AI tools',
    pillars: ['AI agents', 'Python machine learning', 'AI tools tutorials', 'tech news explained'],
  },
  tech: {
    label: 'Technology, entertainment and trends',
    niche: 'tech news',
    pillars: ['new gadgets', 'apps and tools', 'tech explained'],
  },
  edu: {
    label: 'Education and tutorials',
    niche: 'learn coding',
    pillars: ['programming tutorials', 'study tips', 'career skills'],
  },
  biz: {
    label: 'Business and entrepreneurship',
    niche: 'small business',
    pillars: ['entrepreneurship', 'digital marketing', 'startup ideas'],
  },
}

const PALETTES = {
  cyan: { label: 'Cyan tech', primary: '#22D3EE', secondary: '#2563EB', accent: '#F472B6', background: '#050D1A' },
  red: { label: 'Red command', primary: '#EF4444', secondary: '#F97316', accent: '#FACC15', background: '#0B0B10' },
  purple: {
    label: 'Creator purple',
    primary: '#8B5CF6',
    secondary: '#EC4899',
    accent: '#22D3EE',
    background: '#0F0A1F',
  },
  green: { label: 'Fresh green', primary: '#10B981', secondary: '#0EA5E9', accent: '#FBBF24', background: '#04130E' },
}

/** The thirteen questions of the agency brief. `rec` is the recommended answer, `why` says why. */
const QUESTIONS = [
  {
    id: 'brand_name',
    ask: 'What is your channel or brand name?',
    help: 'It goes on thumbnails, in descriptions and becomes your brand name in Social if that is empty.',
    kind: 'text',
    placeholder: 'e.g. Tech With Aamir',
  },
  {
    id: 'platforms',
    ask: 'Which social media platforms should I manage?',
    kind: 'multi',
    options: [
      ['youtube', 'YouTube', 'Long videos and Shorts'],
      ['instagram', 'Instagram', 'Reels and posts'],
      ['facebook', 'Facebook', 'Reels and Page posts'],
      ['linkedin', 'LinkedIn', 'Professional posts'],
      ['x', 'X (Twitter)', 'Short posts'],
    ],
    rec: ['youtube', 'instagram'],
    why: 'Every package already makes a long video, a Short and a Reel for these two. Add more once a rhythm is set.',
  },
  {
    id: 'niche',
    ask: 'What is your main content niche?',
    kind: 'single',
    custom: 'Something else (type a short search phrase)',
    options: Object.entries(NICHES).map(([k, v]) => [k, v.label, `Scans “${v.niche}”, ${v.pillars[0]}…`]),
    rec: 'ai',
    why: 'A focused niche gets scored topics people really search for. “Everything popular” cannot be ranked well.',
  },
  {
    id: 'audience',
    ask: 'Who is your target audience?',
    kind: 'text',
    placeholder: 'Who watches, and what do they want to learn?',
    chips: [
      'Students and developers in India learning AI',
      'Working professionals upskilling in tech',
      'Small business owners using AI tools',
      'Complete beginners of any age',
    ],
    why: 'The script agent writes for this person: examples, words and pace follow from it.',
  },
  {
    id: 'language',
    ask: 'Which language should I use?',
    kind: 'single',
    options: [
      ['en', 'English', 'Indian or international English'],
      ['hi', 'Hindi', 'Devanagari script'],
      ['hinglish', 'English + Hindi (Hinglish)', 'Natural mix, Roman script'],
    ],
    rec: 'hinglish',
    why: 'For Indian audiences Hinglish usually feels most natural. Each package can still pick its own language.',
  },
  {
    id: 'content_types',
    ask: 'What type of content do you want?',
    kind: 'multi',
    options: [
      ['long', 'YouTube long-form', '8–12 minute explainers'],
      ['shorts', 'YouTube Shorts', '9:16, under a minute'],
      ['reels', 'Instagram / Facebook Reels', '9:16 with caption'],
      ['tutorials', 'Tutorials', 'Step-by-step how-tos'],
      ['news', 'News explainers', 'What changed and why it matters'],
      ['reviews', 'Reviews and comparisons', 'Tools side by side'],
      ['posts', 'LinkedIn and X posts', 'Text and graphics'],
      ['stories', 'Storytelling', 'Documentary style'],
    ],
    rec: ['long', 'shorts', 'reels', 'tutorials'],
    why: 'One long tutorial repurposed into a Short and a Reel is the most work-efficient mix.',
  },
  {
    id: 'visual_style',
    ask: 'Should videos use AI-generated visuals, real footage, or both?',
    kind: 'single',
    options: [
      ['generated', 'AI-generated visuals', 'Branded scenes, voice and subtitles, rendered here'],
      ['footage', 'Real footage with AI editing', 'You film; scripts, captions and metadata come from here'],
      ['both', 'Both', 'Rendered videos plus your own clips'],
    ],
    rec: 'generated',
    why: 'Honest note: the video agent renders branded scenes with voice and subtitles today. Editing your own footage on a timeline is not built yet.',
  },
  {
    id: 'voice',
    ask: 'Which voice style do you prefer?',
    kind: 'single',
    options: [
      ['natural', 'Natural', 'Indian English, conversational'],
      ['professional', 'Professional', 'British, clear narration'],
      ['deep', 'Deep', 'Documentary feel'],
      ['calm', 'Calm', 'Soft and slow'],
      ['command', 'Command', 'Energetic, punchy'],
    ],
    rec: 'natural',
    why: 'Neural voices, not robotic. Synthetic narration is disclosed in your description.',
  },
  {
    id: 'colors',
    ask: 'What are your preferred brand colors?',
    kind: 'palette',
    rec: 'cyan',
    why: 'Used on every thumbnail and video scene, so your content is recognisable at a glance.',
  },
  {
    id: 'cadence',
    ask: 'How often should content be published?',
    kind: 'single',
    options: [
      [3, '3 a week', 'Sustainable start'],
      [5, '5 a week', 'Weekdays'],
      [7, 'Daily', 'One a day'],
      [14, 'Twice a day', 'Needs many approvals'],
    ],
    rec: 3,
    why: 'Consistency beats volume. Each piece still passes QA and your approval, so start where you can keep up.',
  },
  {
    id: 'accounts',
    ask: 'Which accounts should be connected?',
    kind: 'accounts',
    why: 'Accounts are connected in Social with each platform’s official sign-in; tokens are stored encrypted and never shown.',
  },
  {
    id: 'budget',
    ask: 'What is your monthly content budget?',
    kind: 'single',
    options: [
      ['free', '₹0: free tools only', 'Gemini free tier, neural voice, FFmpeg'],
      ['small', 'Up to ₹2,000', 'Paid voices or stock media later'],
      ['medium', '₹2,000–10,000', 'Stock footage, music licences'],
      ['large', 'More than ₹10,000', 'Ads and premium tools'],
    ],
    rec: 'free',
    why: 'Everything here runs on free tools today and nothing is ever bought or spent automatically.',
  },
  {
    id: 'publish_mode',
    ask: 'After verification, should content publish automatically under a policy, or should every upload need your approval?',
    kind: 'single',
    options: [
      ['approve_each', 'Ask me before every upload', 'You approve each version'],
      ['policy', 'Automatic after I authorise a policy', 'Within limits you confirm next'],
    ],
    rec: 'approve_each',
    why: 'Start by approving each upload. A policy only works after your first manual approval, and sensitive topics (political, medical, financial, legal, sponsored) always ask you again.',
  },
]

const DEFAULTS = {
  brand_name: '',
  platforms: null,
  niche: null,
  niche_custom: '',
  audience: '',
  language: null,
  content_types: null,
  visual_style: null,
  voice: null,
  colors: null,
  palette: null,
  cadence: null,
  accounts: true,
  budget: null,
  publish_mode: null,
}

function loadDraft() {
  try {
    return JSON.parse(localStorage.getItem(DRAFT_KEY) || 'null')
  } catch {
    return null
  }
}

/** Seed the answers from a saved profile, so re-running setup edits instead of starting blank. */
function fromProfile(profile, setup) {
  if (!profile?.configured) return {}
  const nicheKey = Object.entries(NICHES).find(([, v]) => v.niche === profile.niche)?.[0]
  return {
    brand_name: setup?.brand_name || '',
    platforms: setup?.platforms?.length ? setup.platforms : null,
    niche: nicheKey || 'custom',
    niche_custom: nicheKey ? '' : profile.niche,
    audience: profile.audience || '',
    language: profile.language,
    content_types: setup?.content_types?.length ? setup.content_types : null,
    visual_style: setup?.visual_style || null,
    voice: profile.voice,
    cadence: setup?.cadence || null,
    budget: setup?.budget || null,
    publish_mode: setup?.publish_mode || null,
  }
}

function answered(q, a) {
  const v = a[q.id]
  if (q.kind === 'accounts') return true
  if (q.kind === 'text') return q.id === 'brand_name' ? Boolean(v?.trim()) : true
  if (q.kind === 'multi') return Array.isArray(v) && v.length > 0
  if (q.kind === 'palette') return Boolean(a.palette)
  if (q.id === 'niche') return v === 'custom' ? Boolean(a.niche_custom.trim()) : Boolean(v)
  return v != null
}

function summary(q, a) {
  const v = a[q.id]
  if (q.kind === 'accounts') return 'Connected in Social'
  if (q.kind === 'text') return v?.trim() || 'Skipped'
  if (q.kind === 'palette') return a.palette === 'custom' ? 'Custom colors' : PALETTES[a.palette]?.label
  if (q.id === 'niche') return v === 'custom' ? a.niche_custom : NICHES[v]?.label
  const label = (k) => q.options.find(([x]) => x === k)?.[1] || k
  return Array.isArray(v) ? v.map(label).join(', ') : label(v)
}

export function Setup({ profile, onDone, go }) {
  const [state, setState] = useState(() => {
    const d = loadDraft()
    return d || { step: -1, a: { ...DEFAULTS, ...fromProfile(profile, null) } }
  })
  const [setup, setSetup] = useState(null)
  const [accounts, setAccounts] = useState(null)
  const [saving, setSaving] = useState(false)
  const [done, setDone] = useState(null)
  const [speak, setSpeak] = useState(false)
  const { step, a } = state

  useEffect(() => {
    api('/api/creator/setup')
      .then((r) => {
        setSetup(r.setup)
        if (!loadDraft()) setState((s) => ({ ...s, a: { ...DEFAULTS, ...s.a, ...fromProfile(r.profile, r.setup) } }))
      })
      .catch(() => {})
  }, [])
  useEffect(() => {
    try {
      localStorage.setItem(DRAFT_KEY, JSON.stringify(state))
    } catch {
      /* storage unavailable */
    }
  }, [state])

  const q = step >= 0 && step < QUESTIONS.length ? QUESTIONS[step] : null
  useEffect(() => {
    if (q?.kind === 'accounts' && accounts == null)
      api('/api/social/accounts')
        .then((r) => setAccounts(r.accounts || r || []))
        .catch(() => setAccounts([]))
  }, [q, accounts])
  useEffect(() => {
    if (!speak || !q || !window.speechSynthesis) return
    window.speechSynthesis.cancel()
    window.speechSynthesis.speak(new SpeechSynthesisUtterance(q.ask))
  }, [speak, q])

  const set = (patch) => setState((s) => ({ ...s, a: { ...s.a, ...patch } }))
  const goStep = (n) => setState((s) => ({ ...s, step: n }))
  const next = () => goStep(step + 1)
  const useRec = () => {
    if (q.kind === 'palette') set({ palette: q.rec, colors: PALETTES[q.rec] })
    else set({ [q.id]: q.rec })
  }

  const payload = useMemo(() => {
    const n = a.niche === 'custom' ? null : NICHES[a.niche]
    const colors = a.palette === 'custom' ? a.colors : PALETTES[a.palette]
    return {
      brand_name: a.brand_name.trim(),
      platforms: a.platforms || [],
      niche: n ? n.niche : a.niche_custom.trim(),
      pillars: n ? n.pillars : [],
      audience: a.audience.trim(),
      language: a.language || 'en',
      content_types: a.content_types || [],
      visual_style: a.visual_style || 'generated',
      voice: a.voice || 'natural',
      colors: colors
        ? {
            primary: colors.primary,
            secondary: colors.secondary,
            accent: colors.accent,
            background: colors.background,
          }
        : {},
      cadence: a.cadence || 3,
      budget: a.budget || '',
      publish_mode: a.publish_mode || 'approve_each',
    }
  }, [a])

  const save = async () => {
    setSaving(true)
    try {
      const r = await api('/api/creator/setup', { method: 'POST', json: payload })
      try {
        localStorage.removeItem(DRAFT_KEY)
      } catch {
        /* storage unavailable */
      }
      setDone(r)
      toast.ok('Setup saved. Your content agency is configured.')
      onDone(r.profile)
    } catch (e) {
      toast.err(e)
    } finally {
      setSaving(false)
    }
  }

  if (done)
    return (
      <section className="cs-card cs-setup-done" aria-label="Setup complete">
        <CheckCircle2 size={28} aria-hidden="true" />
        <h2>Your content agency is set up.</h2>
        <p className="cs-dim">
          {payload.brand_name || 'Your channel'} · {payload.platforms.length} platform
          {payload.platforms.length === 1 ? '' : 's'} · {payload.cadence} a week ·{' '}
          {payload.publish_mode === 'policy' ? 'automatic within a policy' : 'you approve every upload'}
        </p>
        <h3>Next actions</h3>
        <ol className="cs-next">
          <li>Find today’s best topics: I score them from real search and demand signals.</li>
          {payload.publish_mode === 'policy' && (
            <li>Confirm your publishing policy limits. Until you do, everything waits for your approval.</li>
          )}
          <li>Connect accounts in Social so approved posts can be scheduled.</li>
        </ol>
        <div className="cs-row">
          <button className="btn primary" onClick={() => onDone(done.profile, 'scan')}>
            <Radar size={15} aria-hidden="true" /> Find opportunities now
          </button>
          {payload.publish_mode === 'policy' && (
            <button className="btn" onClick={() => onDone(done.profile, 'publishing')}>
              <ShieldCheck size={15} aria-hidden="true" /> Set the publishing policy
            </button>
          )}
          <button className="btn ghost" onClick={() => go?.('social-accounts')}>
            Connect accounts
          </button>
        </div>
      </section>
    )

  if (step < 0)
    return (
      <section className="cs-card cs-setup-intro" aria-label="Introduction">
        <p className="cs-eyebrow">Your AI content agency</p>
        <h2>
          I research, plan, write, voice, edit, check and prepare your content. You stay in control of publishing.
        </h2>
        <div className="cs-loop" aria-label="The improvement cycle">
          {[
            ['Research', 'Real search and demand signals'],
            ['Plan', 'Scored ideas with reasons'],
            ['Create', 'Script, titles, Short, Reel'],
            ['Edit', 'Platform limits, chapters'],
            ['Verify', 'QA report, sensitive topics'],
            ['Publish', 'Only after your approval'],
            ['Analyze', 'Only real platform numbers'],
            ['Improve', 'Next topics from results'],
          ].map(([t, d], i) => (
            <div key={t} className="cs-loop-step">
              <b>
                {i + 1}. {t}
              </b>
              <small>{d}</small>
            </div>
          ))}
        </div>
        <p className="cs-intro">
          <Sparkles size={15} aria-hidden="true" /> My recommended strategy: one focused niche, one long tutorial a week
          repurposed into a Short and a Reel, each approved by you, and grown from what your audience actually watches.
          I’ll ask {QUESTIONS.length} quick questions, one at a time, and recommend an answer for each.
        </p>
        <div className="cs-row">
          <button className="btn primary" onClick={() => goStep(0)}>
            <MessageCircleQuestion size={15} aria-hidden="true" />{' '}
            {setup?.setup_done ? 'Review my setup' : 'Start setup'}
          </button>
          <span className="cs-dim">About 2 minutes. Your answers are kept in this browser until you save.</span>
        </div>
      </section>
    )

  const total = QUESTIONS.length
  if (!q)
    return (
      <section className="cs-card cs-setup-review" aria-label="Review your answers">
        <p className="cs-eyebrow">Review</p>
        <h2>Here’s your content agency. Save it, or change any answer.</h2>
        <dl className="cs-answers">
          {QUESTIONS.map((x, i) => (
            <div key={x.id}>
              <dt>{x.ask}</dt>
              <dd>
                {summary(x, a)}{' '}
                <button className="cs-textbtn" onClick={() => goStep(i)} aria-label={`Change: ${x.ask}`}>
                  <Pencil size={12} aria-hidden="true" /> Change
                </button>
              </dd>
            </div>
          ))}
        </dl>
        <div className="cs-row">
          <button className="btn ghost" onClick={() => goStep(total - 1)}>
            <ArrowLeft size={15} aria-hidden="true" /> Back
          </button>
          <button
            className="btn primary"
            onClick={save}
            disabled={saving || !payload.platforms.length || !payload.niche}
          >
            {saving ? (
              <Loader2 size={15} className="cs-spin" aria-hidden="true" />
            ) : (
              <Check size={15} aria-hidden="true" />
            )}{' '}
            Save setup
          </button>
        </div>
      </section>
    )

  const isRec = (k) => (Array.isArray(q.rec) ? q.rec.includes(k) : q.rec === k)
  const recLabel = Array.isArray(q.rec)
    ? q.rec.map((k) => q.options.find(([x]) => x === k)?.[1]).join(', ')
    : q.kind === 'palette'
      ? PALETTES[q.rec].label
      : q.options?.find(([x]) => x === q.rec)?.[1]
  return (
    <div className="cs-setup">
      <ol className="cs-chat" aria-label="Your answers so far">
        {QUESTIONS.slice(0, step).map((x, i) => (
          <li key={x.id}>
            <span className="cs-chat-q">{x.ask}</span>
            <button className="cs-chat-a" onClick={() => goStep(i)} title="Change this answer">
              {summary(x, a)}
            </button>
          </li>
        ))}
      </ol>

      <section className="cs-card cs-ask" aria-labelledby="cs-ask-title">
        <div className="cs-ask-head">
          <span className="cs-eyebrow">
            Question {step + 1} of {total}
          </span>
          <span className="cs-progress" aria-hidden="true">
            <i style={{ width: `${((step + 1) / total) * 100}%` }} />
          </span>
          {'speechSynthesis' in window && (
            <button
              className="btn ghost sm"
              onClick={() => setSpeak((s) => !s)}
              aria-pressed={speak}
              title="Read each question aloud"
            >
              {speak ? <Volume2 size={14} aria-hidden="true" /> : <VolumeX size={14} aria-hidden="true" />} Voice
            </button>
          )}
        </div>
        <h2 id="cs-ask-title">{q.ask}</h2>
        {q.help && <p className="cs-dim">{q.help}</p>}

        {q.kind === 'text' && (
          <>
            {q.id === 'audience' ? (
              <textarea
                className="cs-input"
                rows={2}
                value={a[q.id]}
                maxLength={500}
                placeholder={q.placeholder}
                onChange={(e) => set({ [q.id]: e.target.value })}
                aria-label={q.ask}
              />
            ) : (
              <input
                className="cs-input"
                value={a[q.id]}
                maxLength={120}
                placeholder={q.placeholder}
                onChange={(e) => set({ [q.id]: e.target.value })}
                onKeyDown={(e) => e.key === 'Enter' && answered(q, a) && next()}
                aria-label={q.ask}
                autoFocus
              />
            )}
            {q.chips && (
              <div className="cs-row cs-chips">
                {q.chips.map((c) => (
                  <button key={c} className={`cs-chip${a[q.id] === c ? ' on' : ''}`} onClick={() => set({ [q.id]: c })}>
                    {c}
                  </button>
                ))}
              </div>
            )}
          </>
        )}

        {(q.kind === 'single' || q.kind === 'multi') && (
          <div className="cs-options" role={q.kind === 'single' ? 'radiogroup' : 'group'} aria-label={q.ask}>
            {q.options.map(([k, label, sub]) => {
              const on = q.kind === 'multi' ? (a[q.id] || []).includes(k) : a[q.id] === k
              return (
                <button
                  key={k}
                  role={q.kind === 'single' ? 'radio' : 'checkbox'}
                  aria-checked={on}
                  className={`cs-option${on ? ' on' : ''}`}
                  onClick={() =>
                    q.kind === 'multi'
                      ? set({ [q.id]: on ? a[q.id].filter((x) => x !== k) : [...(a[q.id] || []), k] })
                      : set({ [q.id]: k })
                  }
                >
                  <span className="cs-option-mark" aria-hidden="true">
                    {on && <Check size={13} />}
                  </span>
                  <span>
                    <b>{label}</b>
                    {isRec(k) && <em className="cs-rec">Recommended</em>}
                    <small>{sub}</small>
                  </span>
                </button>
              )
            })}
            {q.custom && (
              <button
                role="radio"
                aria-checked={a[q.id] === 'custom'}
                className={`cs-option${a[q.id] === 'custom' ? ' on' : ''}`}
                onClick={() => set({ [q.id]: 'custom' })}
              >
                <span className="cs-option-mark" aria-hidden="true">
                  {a[q.id] === 'custom' && <Check size={13} />}
                </span>
                <span>
                  <b>{q.custom}</b>
                </span>
              </button>
            )}
          </div>
        )}
        {q.id === 'niche' && a.niche === 'custom' && (
          <input
            className="cs-input"
            value={a.niche_custom}
            maxLength={200}
            placeholder="e.g. personal finance for students"
            onChange={(e) => set({ niche_custom: e.target.value })}
            aria-label="Your niche as a short search phrase"
            autoFocus
          />
        )}

        {q.kind === 'palette' && (
          <div className="cs-options cs-palettes" role="radiogroup" aria-label={q.ask}>
            {Object.entries(PALETTES).map(([k, p]) => (
              <button
                key={k}
                role="radio"
                aria-checked={a.palette === k}
                className={`cs-option${a.palette === k ? ' on' : ''}`}
                onClick={() => set({ palette: k, colors: p })}
              >
                <Swatch c={p} />
                <span>
                  <b>{p.label}</b>
                  {k === q.rec && <em className="cs-rec">Recommended</em>}
                </span>
              </button>
            ))}
            <button
              role="radio"
              aria-checked={a.palette === 'custom'}
              className={`cs-option${a.palette === 'custom' ? ' on' : ''}`}
              onClick={() => set({ palette: 'custom', colors: a.colors || PALETTES.cyan })}
            >
              <Swatch c={a.palette === 'custom' && a.colors ? a.colors : PALETTES.cyan} />
              <span>
                <b>My own colors</b>
              </span>
            </button>
          </div>
        )}
        {q.kind === 'palette' && a.palette === 'custom' && (
          <div className="cs-row cs-colors">
            {['primary', 'secondary', 'accent', 'background'].map((k) => (
              <label key={k} className="cs-color">
                <input
                  type="color"
                  value={a.colors?.[k] || '#000000'}
                  onChange={(e) => set({ colors: { ...a.colors, [k]: e.target.value.toUpperCase() } })}
                />
                <span>{k}</span>
              </label>
            ))}
          </div>
        )}
        {q.kind === 'palette' && a.palette && (
          <ThumbPreview c={a.palette === 'custom' ? a.colors : PALETTES[a.palette]} name={a.brand_name} />
        )}

        {q.kind === 'accounts' && (
          <div className="cs-accounts">
            {accounts == null ? (
              <p className="cs-dim">Checking connected accounts…</p>
            ) : accounts.length ? (
              <ul className="cs-mini-list">
                {accounts.map((x) => (
                  <li key={x.id}>
                    <span>
                      {x.platform_name || x.platform} {x.handle}
                    </span>
                    <b>{x.status}</b>
                  </li>
                ))}
              </ul>
            ) : (
              <p className="cs-dim">No accounts connected yet. You can continue and connect them later.</p>
            )}
            <p className="cs-dim">
              YouTube uploads stay manual: Google requires app verification for upload access. Approved YouTube packages
              come with the video, thumbnail, title, description, tags and chapters ready to upload.
            </p>
            <button className="btn sm" onClick={() => go?.('social-accounts')}>
              Open Social accounts
            </button>
          </div>
        )}

        {q.why && (
          <p className="cs-why">
            <Sparkles size={14} aria-hidden="true" />
            <span>
              {recLabel && (
                <>
                  <b>I recommend: {recLabel}.</b>{' '}
                </>
              )}
              {q.why}
            </span>
          </p>
        )}

        <div className="cs-row cs-ask-actions">
          <button className="btn ghost" onClick={() => goStep(step - 1)}>
            <ArrowLeft size={15} aria-hidden="true" /> Back
          </button>
          {q.rec != null && (
            <button className="btn" onClick={useRec}>
              Use recommended
            </button>
          )}
          <button className="btn primary" onClick={next} disabled={!answered(q, a)}>
            {step === total - 1 ? 'Review' : 'Next'} <ArrowRight size={15} aria-hidden="true" />
          </button>
        </div>
      </section>
    </div>
  )
}

function Swatch({ c }) {
  return (
    <span className="cs-swatch" aria-hidden="true">
      {['background', 'primary', 'secondary', 'accent'].map((k) => (
        <i key={k} style={{ background: c[k] }} />
      ))}
    </span>
  )
}

/** A rough preview of how a thumbnail looks in these colors (the real one is rendered by the server). */
function ThumbPreview({ c, name }) {
  if (!c) return null
  return (
    <div
      className="cs-thumb-preview"
      style={{ background: `linear-gradient(135deg, ${c.background}, ${c.secondary}55)`, borderColor: c.primary }}
      aria-label="Thumbnail color preview"
      role="img"
    >
      <span style={{ background: c.accent, color: c.background }}>NEW</span>
      <b style={{ color: '#fff' }}>
        AI agents <i style={{ color: c.primary, fontStyle: 'normal' }}>explained</i>
      </b>
      <small style={{ color: c.primary }}>{name || 'Your channel'}</small>
    </div>
  )
}
