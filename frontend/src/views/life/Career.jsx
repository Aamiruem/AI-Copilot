// Career & learning: a job-application tracker (nothing is submitted for you), follow-ups, skill gaps from your
// target jobs, and a weekly study plan with logged sessions.
import { BookOpen, Briefcase, Clock, GraduationCap, Plus, Target, Trash2, TrendingUp } from 'lucide-react'
import { useState } from 'react'
import { Bar, Empty, JOB_STATUSES, Section, label, save, shortDay, useLife } from './shared'

function JobForm({ onDone }) {
  const today = new Date().toLocaleDateString('en-CA')
  const [f, setF] = useState({ company: '', role: '', status: 'applied', applied_on: today, skills: '', link: '' })
  return (
    <form
      className="lf-add"
      aria-label="Track a job application"
      onSubmit={async (e) => {
        e.preventDefault()
        if (await save('jobs', f, { ok: 'Application tracked.' })) {
          setF({ ...f, company: '', role: '', skills: '', link: '' })
          onDone()
        }
      }}
    >
      <input
        aria-label="Company"
        placeholder="Company"
        value={f.company}
        maxLength={160}
        onChange={(e) => setF({ ...f, company: e.target.value })}
      />
      <input
        aria-label="Role"
        placeholder="Role"
        value={f.role}
        maxLength={160}
        onChange={(e) => setF({ ...f, role: e.target.value })}
      />
      <select aria-label="Status" value={f.status} onChange={(e) => setF({ ...f, status: e.target.value })}>
        {JOB_STATUSES.map((s) => (
          <option key={s} value={s}>
            {label(s)}
          </option>
        ))}
      </select>
      <input
        aria-label="Skills the job asks for"
        placeholder="Skills asked (comma separated)"
        value={f.skills}
        onChange={(e) => setF({ ...f, skills: e.target.value })}
      />
      <input
        aria-label="Job link"
        type="url"
        placeholder="https://…"
        value={f.link}
        onChange={(e) => setF({ ...f, link: e.target.value })}
      />
      <button className="btn sm primary" disabled={!f.company.trim()}>
        <Plus size={14} aria-hidden="true" /> Track
      </button>
    </form>
  )
}

function Job({ j, done }) {
  const [next, setNext] = useState({ next_step: j.next_step, next_date: j.next_date })
  return (
    <li className="lf-job">
      <div className="lf-row lf-between">
        <span>
          <strong>{j.role || 'Role'}</strong> · {j.company}
          {j.link && (
            <>
              {' '}
              ·{' '}
              <a href={j.link} target="_blank" rel="noopener noreferrer">
                posting
              </a>
            </>
          )}
        </span>
        <span className="lf-row">
          <label className="sr-only" htmlFor={`js-${j.id}`}>
            Status for {j.company}
          </label>
          <select
            id={`js-${j.id}`}
            className={`lf-status s-${j.status}`}
            value={j.status}
            onChange={(e) => void save('jobs', { status: e.target.value }, { id: j.id, done })}
          >
            {JOB_STATUSES.map((s) => (
              <option key={s} value={s}>
                {label(s)}
              </option>
            ))}
          </select>
          <button
            className="btn sm ghost icon"
            aria-label={`Delete ${j.company}`}
            onClick={() =>
              window.confirm(`Stop tracking ${j.company}?`) &&
              void save('jobs', null, { id: j.id, method: 'DELETE', done })
            }
          >
            <Trash2 size={13} />
          </button>
        </span>
      </div>
      <span className="lf-sub">
        {j.applied_on ? `Applied ${shortDay(j.applied_on)}` : 'Not applied yet'}
        {j.skills ? ` · ${j.skills}` : ''}
      </span>
      <form
        className="lf-row"
        aria-label={`Next step for ${j.company}`}
        onSubmit={(e) => {
          e.preventDefault()
          void save('jobs', next, { id: j.id, done, ok: 'Next step saved.' })
        }}
      >
        <input
          aria-label="Next step"
          placeholder="Next step (e.g. Technical round)"
          value={next.next_step}
          maxLength={200}
          onChange={(e) => setNext({ ...next, next_step: e.target.value })}
        />
        <input
          type="date"
          aria-label="Next step date"
          value={next.next_date}
          onChange={(e) => setNext({ ...next, next_date: e.target.value })}
        />
        <button className="btn sm ghost">Save</button>
      </form>
    </li>
  )
}

export function Career({ version, refresh }) {
  const { data: s, error, reload } = useLife('/api/life/career', version)
  const [lf, setLf] = useState({ topic: '', level: 1, target_level: 4, weekly_hours: 5 })
  const [log, setLog] = useState({ learning_id: '', minutes: 30 })
  if (error) return <p className="lf-note warn">{error}</p>
  if (!s) return <p className="lf-empty">Loading…</p>
  const done = () => {
    void reload()
    refresh()
  }
  const active = ['wishlist', 'applied', 'interview', 'offer']
  return (
    <div className="lf-page">
      <div className="lf-pipeline" role="list" aria-label="Application pipeline">
        {JOB_STATUSES.map((st) => (
          <div key={st} role="listitem" className={`lf-pipe s-${st}`}>
            <b>{s.pipeline[st] || 0}</b>
            <span>{label(st)}</span>
          </div>
        ))}
      </div>
      <div className="lf-grid">
        <Section title="Applications" icon={Briefcase} className="lf-span2">
          <JobForm onDone={done} />
          {s.jobs.length === 0 ? (
            <Empty>No applications tracked. Say “I applied to Infosys for the data analyst role”.</Empty>
          ) : (
            <ul className="lf-jobs">
              {[...s.jobs]
                .sort((a, b) => active.indexOf(b.status) - active.indexOf(a.status))
                .map((j) => (
                  <Job key={`${j.id}-${j.updated_at}`} j={j} done={done} />
                ))}
            </ul>
          )}
          <p className="lf-sub">{s.note}</p>
        </Section>

        <Section title="Follow-ups" icon={Clock}>
          {s.follow_ups.length === 0 ? (
            <Empty>Nothing needs a follow-up right now.</Empty>
          ) : (
            <ul className="lf-list">
              {s.follow_ups.map((f) => (
                <li key={f.id + f.title} className={f.overdue ? 'lf-red' : ''}>
                  <Clock size={14} aria-hidden="true" /> {f.title}
                  {f.date && <span className="lf-sub"> · {shortDay(f.date)}</span>}
                </li>
              ))}
            </ul>
          )}
        </Section>

        <Section title="Skill gaps" icon={TrendingUp}>
          {s.missing_skills.length > 0 && (
            <>
              <p className="lf-sub">Asked for by your target jobs, not tracked yet:</p>
              <div className="lf-row lf-wrap">
                {s.missing_skills.map((m) => (
                  <button
                    key={m.skill}
                    className="lf-pill"
                    onClick={() => void save('learning', { topic: m.skill, level: 0, target_level: 3 }, { done })}
                    title="Start tracking this skill"
                  >
                    <Plus size={12} aria-hidden="true" /> {m.skill} ({m.jobs})
                  </button>
                ))}
              </div>
            </>
          )}
          {s.gaps.length === 0 && s.missing_skills.length === 0 && (
            <Empty>Add the skills your target jobs ask for, and your levels below, to see the gaps.</Empty>
          )}
          {s.gaps.map((g) => (
            <div key={g.topic} className="lf-budget">
              <span>
                {g.topic}
                <b>
                  level {g.level} → {g.target}
                  {g.wanted_by ? ` · ${g.wanted_by} job${g.wanted_by > 1 ? 's' : ''}` : ''}
                </b>
              </span>
              <Bar pct={(100 * g.level) / Math.max(1, g.target)} />
            </div>
          ))}
        </Section>

        <Section title="Study plan this week" icon={GraduationCap}>
          {s.study_plan.length === 0 ? (
            <Empty>Add a skill or course to get a weekly study plan.</Empty>
          ) : (
            s.study_plan.map((p) => (
              <div key={p.id} className="lf-budget">
                <span>
                  {p.topic}
                  <b>
                    {p.week_done_min} / {p.week_target_min} min · today {p.today_min} min
                  </b>
                </span>
                <Bar pct={p.pct} state={p.pct >= 100 ? 'good' : ''} />
              </div>
            ))
          )}
          {s.learning.length > 0 && (
            <form
              className="lf-add"
              aria-label="Log a study session"
              onSubmit={async (e) => {
                e.preventDefault()
                if (await save('study', { ...log, minutes: Number(log.minutes) }, { ok: 'Study session logged.' }))
                  done()
              }}
            >
              <select
                aria-label="Topic"
                required
                value={log.learning_id}
                onChange={(e) => setLog({ ...log, learning_id: e.target.value })}
              >
                <option value="">Log study for…</option>
                {s.learning.map((x) => (
                  <option key={x.id} value={x.id}>
                    {x.topic}
                  </option>
                ))}
              </select>
              <input
                aria-label="Minutes"
                type="number"
                min="1"
                max="1440"
                value={log.minutes}
                onChange={(e) => setLog({ ...log, minutes: e.target.value })}
              />
              <button className="btn sm" disabled={!log.learning_id}>
                <Clock size={13} aria-hidden="true" /> Log
              </button>
            </form>
          )}
          <p className="lf-sub">Tip: say “I studied Python for 45 minutes”.</p>
        </Section>

        <Section title="Skills & courses" icon={BookOpen}>
          <ul className="lf-list">
            {s.learning.map((x) => (
              <li key={x.id}>
                <span className="lf-grow">
                  {x.topic}{' '}
                  <span className="lf-sub">
                    · {x.kind} · level {x.level}/{x.target_level} · {x.weekly_hours} h/week
                  </span>
                </span>
                <button
                  className="btn sm ghost"
                  aria-label={`Level up ${x.topic}`}
                  disabled={x.level >= 5}
                  onClick={() => void save('learning', { level: x.level + 1 }, { id: x.id, done })}
                >
                  +1
                </button>
                <button
                  className="btn sm ghost icon"
                  aria-label={`Delete ${x.topic}`}
                  onClick={() => void save('learning', null, { id: x.id, method: 'DELETE', done })}
                >
                  <Trash2 size={13} />
                </button>
              </li>
            ))}
          </ul>
          <form
            className="lf-add"
            aria-label="Add a skill or course"
            onSubmit={async (e) => {
              e.preventDefault()
              if (await save('learning', lf, { ok: 'Added to your learning plan.' })) {
                setLf({ ...lf, topic: '' })
                done()
              }
            }}
          >
            <input
              aria-label="Skill or course"
              placeholder="e.g. SQL, Power BI, DSA"
              value={lf.topic}
              maxLength={160}
              onChange={(e) => setLf({ ...lf, topic: e.target.value })}
            />
            <select
              aria-label="Current level"
              value={lf.level}
              onChange={(e) => setLf({ ...lf, level: Number(e.target.value) })}
            >
              {[0, 1, 2, 3, 4, 5].map((n) => (
                <option key={n} value={n}>
                  Now {n}
                </option>
              ))}
            </select>
            <select
              aria-label="Target level"
              value={lf.target_level}
              onChange={(e) => setLf({ ...lf, target_level: Number(e.target.value) })}
            >
              {[1, 2, 3, 4, 5].map((n) => (
                <option key={n} value={n}>
                  Goal {n}
                </option>
              ))}
            </select>
            <input
              aria-label="Hours per week"
              type="number"
              min="0"
              max="80"
              step="0.5"
              value={lf.weekly_hours}
              onChange={(e) => setLf({ ...lf, weekly_hours: Number(e.target.value) })}
            />
            <button className="btn sm" disabled={!lf.topic.trim()}>
              <Target size={13} aria-hidden="true" /> Add
            </button>
          </form>
        </Section>
      </div>
    </div>
  )
}
