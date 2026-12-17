// The 13-course curriculum: lessons with commands, exercises and scenarios, a project, a quiz graded on the server
// (80% to pass) and a certificate with a public verification ID once every lesson is done and the quiz is passed.
import {
  ArrowLeft,
  Award,
  BookOpen,
  CheckCircle2,
  ClipboardCheck,
  FlaskConical,
  GraduationCap,
  Loader2,
  Printer,
  Target,
  Terminal,
  XCircle,
} from 'lucide-react'
import { useState } from 'react'
import { createPortal } from 'react-dom'
import { api, getApiBase } from '../../lib/api'
import { toast } from '../../lib/toast'
import { Panel } from './shared'
import { ink } from '../../lib/ink'

const LEVEL_COLOR = { beginner: '#22e58b', intermediate: '#facc15', advanced: '#f43f5e' }

export function courseProgress(c) {
  const total = c.lessons.length + 1 // every lesson + the quiz
  return Math.round((100 * (c.lessons_done + (c.quiz_passed ? 1 : 0))) / total)
}

export function CourseCatalog({ data, setData, go }) {
  const [open, setOpen] = useState(null)
  const course = data?.courses?.find((c) => c.id === open)
  if (!data) return <div className="cy-empty">Loading…</div>
  if (course) return <Course c={course} data={data} setData={setData} back={() => setOpen(null)} go={go} />
  const finished = data.courses.filter((c) => c.complete).length
  return (
    <Panel title={`Courses — ${finished}/${data.courses.length} completed`} icon={GraduationCap} className="glow-cyan">
      <div className="cy-grid three">
        {data.courses.map((c) => {
          const pct = courseProgress(c)
          return (
            <button
              key={c.id}
              className="lib-card"
              style={{ textAlign: 'left', cursor: 'pointer', color: 'inherit', font: 'inherit' }}
              onClick={() => setOpen(c.id)}
            >
              <div className="cy-row">
                <span className="mono cy-dim">{String(c.n).padStart(2, '0')}</span>
                <h4 style={{ flex: 1 }}>{c.title}</h4>
                {c.certified ? (
                  <Award size={16} color="#facc15" />
                ) : c.complete ? (
                  <CheckCircle2 size={16} color="#22e58b" />
                ) : null}
              </div>
              <p className="cy-small cy-dim" style={{ margin: '6px 0' }}>
                {c.summary}
              </p>
              <div className="cy-row cy-small" style={{ gap: 6 }}>
                <span className="tag" style={{ color: ink(LEVEL_COLOR[c.level]) }}>
                  {c.level}
                </span>
                <span className="cy-dim">{c.lessons.length} lessons · quiz · project</span>
                <span className="spacer" style={{ flex: 1 }} />
                <b className="mono">{pct}%</b>
              </div>
              <div
                role="progressbar"
                aria-valuenow={pct}
                aria-valuemin={0}
                aria-valuemax={100}
                aria-label={`${c.title} progress`}
                style={{ height: 4, background: 'rgba(148,163,184,.18)', borderRadius: 4, marginTop: 6 }}
              >
                <div
                  style={{ width: `${pct}%`, height: '100%', background: 'var(--cy-cyan, #22d3ee)', borderRadius: 4 }}
                />
              </div>
            </button>
          )
        })}
      </div>
    </Panel>
  )
}

function Course({ c, data, setData, back, go }) {
  const lessons = c.lessons.map((id) => data.lessons.find((l) => l.id === id)).filter(Boolean)
  const [lesson, setLesson] = useState(lessons.find((l) => !l.done)?.id || null)
  const [picked, setPicked] = useState({})
  const [result, setResult] = useState(null)
  const [busy, setBusy] = useState('')
  const [cert, setCert] = useState(null)

  const complete = async (id) => {
    try {
      setData(await api(`/api/cyber/academy/lessons/${id}/complete`, { method: 'POST' }))
      toast.ok('Lesson completed (+10)')
      const next = lessons.find((l) => !l.done && l.id !== id)
      setLesson(next?.id || null)
    } catch (e) {
      toast.err(e)
    }
  }
  const submit = async () => {
    setBusy('quiz')
    try {
      const r = await api(`/api/cyber/academy/courses/${c.id}/quiz`, {
        method: 'POST',
        json: { answers: c.quiz.map((_, i) => picked[i]) },
      })
      setResult(r)
      setData(r)
      r.passed
        ? toast.ok(`Passed with ${r.score}%`)
        : toast.err(`${r.score}% — ${data.pass_mark}% needed. Review and retry.`)
    } catch (e) {
      toast.err(e)
    } finally {
      setBusy('')
    }
  }
  const certificate = async () => {
    setBusy('cert')
    try {
      setCert(await api(`/api/cyber/academy/courses/${c.id}/certificate`, { method: 'POST' }))
      const fresh = await api('/api/cyber/academy')
      setData(fresh)
    } catch (e) {
      toast.err(e)
    } finally {
      setBusy('')
    }
  }
  const answered = c.quiz.every((_, i) => picked[i] !== undefined)

  return (
    <Panel
      title={`${c.n}. ${c.title}`}
      icon={GraduationCap}
      className="glow-cyan"
      right={
        <button className="cy-btn sm ghost" onClick={back}>
          <ArrowLeft size={13} /> All courses
        </button>
      }
    >
      <p className="cy-small cy-dim" style={{ marginTop: 0 }}>
        {c.summary} · Progress {courseProgress(c)}%
      </p>

      <h4 className="cy-row" style={{ gap: 6 }}>
        <BookOpen size={14} /> Lessons ({c.lessons_done}/{lessons.length})
      </h4>
      <div className="cy-list">
        {lessons.map((l, i) => (
          <div key={l.id}>
            <div className="cy-item click" onClick={() => setLesson(lesson === l.id ? null : l.id)}>
              {l.done ? <CheckCircle2 size={16} color="#22e58b" /> : <BookOpen size={16} className="cy-dim" />}
              <div className="grow">
                <div className="t">
                  {i + 1}. {l.title}
                </div>
                <div className="s">
                  {l.track} · {l.minutes} min
                </div>
              </div>
            </div>
            {lesson === l.id && (
              <div className="finding">
                <b className="cy-small">Theory</b>
                <p style={{ lineHeight: 1.65, marginTop: 4 }}>{l.body}</p>
                {l.commands?.length > 0 && (
                  <>
                    <b className="cy-small cy-row" style={{ gap: 4 }}>
                      <Terminal size={12} /> Commands
                    </b>
                    <pre className="cy-console" style={{ height: 'auto', margin: '4px 0 8px' }}>
                      {l.commands.join('\n')}
                    </pre>
                  </>
                )}
                {l.exercise && (
                  <p className="cy-small">
                    <FlaskConical size={12} /> <b>Practical exercise:</b> {l.exercise}
                  </p>
                )}
                {l.scenario && (
                  <p className="cy-small">
                    <Target size={12} /> <b>Real-world scenario:</b> {l.scenario}
                  </p>
                )}
                <div className="cy-row">
                  {!l.done && (
                    <button className="cy-btn sm primary" onClick={() => complete(l.id)}>
                      Mark complete
                    </button>
                  )}
                  {l.commands?.length > 0 && (
                    <button className="cy-btn sm ghost" onClick={() => go('cyber-terminal')}>
                      Practise in the terminal
                    </button>
                  )}
                </div>
              </div>
            )}
          </div>
        ))}
      </div>

      <h4 className="cy-row" style={{ gap: 6, marginTop: 14 }}>
        <Target size={14} /> Course project
      </h4>
      <p className="cy-small">{c.project}</p>

      <h4 className="cy-row" style={{ gap: 6, marginTop: 14 }}>
        <ClipboardCheck size={14} /> Quiz — {data.pass_mark}% to pass{' '}
        {c.quiz_passed && <CheckCircle2 size={14} color="#22e58b" />}
      </h4>
      {c.quiz.map((q, i) => {
        const res = result?.results?.[i]
        return (
          <fieldset key={i} className="finding" style={{ border: 0 }}>
            <legend className="cy-small" style={{ fontWeight: 600 }}>
              {i + 1}. {q.q}
            </legend>
            {q.options.map((o, j) => (
              <label key={j} className="cy-row cy-small" style={{ gap: 6, padding: '2px 0' }}>
                <input
                  type="radio"
                  name={`${c.id}-q${i}`}
                  checked={picked[i] === j}
                  onChange={() => {
                    setPicked((p) => ({ ...p, [i]: j }))
                    setResult(null)
                  }}
                />
                {o}
                {res && j === res.answer && <CheckCircle2 size={12} color="#22e58b" />}
                {res && !res.correct && picked[i] === j && <XCircle size={12} color="#f43f5e" />}
              </label>
            ))}
            {res && <small className="cy-dim">{res.why}</small>}
          </fieldset>
        )
      })}
      <div className="cy-row" style={{ marginTop: 8 }}>
        <button className="cy-btn sm primary" disabled={!answered || busy === 'quiz'} onClick={submit}>
          {busy === 'quiz' ? <Loader2 size={13} className="spin" /> : 'Submit answers'}
        </button>
        {result && (
          <b style={{ color: result.passed ? '#22e58b' : '#f43f5e' }}>
            Score {result.score}% — {result.passed ? 'passed' : 'not passed yet'}
          </b>
        )}
      </div>

      <h4 className="cy-row" style={{ gap: 6, marginTop: 14 }}>
        <Award size={14} /> Certificate
      </h4>
      {c.complete ? (
        <button className="cy-btn sm primary" disabled={busy === 'cert'} onClick={certificate}>
          {busy === 'cert' ? (
            <Loader2 size={13} className="spin" />
          ) : c.certified ? (
            'View certificate'
          ) : (
            'Get my certificate'
          )}
        </button>
      ) : (
        <p className="cy-small cy-dim">
          Complete all {lessons.length} lessons and pass the quiz to unlock your certificate.
        </p>
      )}
      {cert && <Certificate cert={cert} onClose={() => setCert(null)} />}
    </Panel>
  )
}

function Certificate({ cert, onClose }) {
  const verifyUrl = `${getApiBase()}/api/cyber/academy/verify/${cert.verification_id}`
  // Portal to <body>: panels with backdrop filters would otherwise trap position: fixed inside them.
  return createPortal(
    <div className="cy-cert-wrap" role="dialog" aria-modal="true" aria-label="Course certificate">
      <div className="cy-cert">
        <Award size={42} color="#facc15" />
        <small className="cy-cert-kicker">Cyber Command Academy</small>
        <h2>Certificate of completion</h2>
        <p>This certifies that</p>
        <h1>{cert.holder}</h1>
        <p>has completed all {cert.lessons} lessons and passed the assessment of</p>
        <h3>{cert.course}</h3>
        <p className="cy-small">
          Level: {cert.level} · Issued {new Date(cert.issued).toLocaleDateString()}
        </p>
        <p className="cy-small mono">Verification ID: {cert.verification_id}</p>
        <p className="cy-small cy-dim" style={{ wordBreak: 'break-all' }}>
          Verify at {verifyUrl}
        </p>
        <div className="cy-row cy-cert-actions" style={{ justifyContent: 'center' }}>
          <button className="cy-btn sm primary" onClick={() => window.print()}>
            <Printer size={13} /> Print / save as PDF
          </button>
          <button className="cy-btn sm ghost" onClick={onClose}>
            Close
          </button>
        </div>
      </div>
    </div>,
    document.body,
  )
}
