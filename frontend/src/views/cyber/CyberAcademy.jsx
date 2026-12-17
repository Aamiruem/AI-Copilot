// Academy & Intel: security modes, 13 courses (lessons, quizzes, certificates), CTF challenges, MITRE ATT&CK coverage and an
// attack-chain view built from your own findings.
import { Award, CheckCircle2, Flag, Layers, Lightbulb, Loader2, ShieldCheck } from 'lucide-react'
import { useMemo, useState } from 'react'
import { api } from '../../lib/api'
import { toast } from '../../lib/toast'
import { CourseCatalog } from './CyberCourses'
import { CyberFrame, Panel, useCyberData } from './shared'
import { ink } from '../../lib/ink'

const MODES = [
  {
    id: 'white',
    name: 'White hat',
    color: '#e6f1ff',
    text: 'Authorized penetration testing and auditing.',
    items: [
      '⚡ HACK: full, web, API, TLS, port & vuln assessments',
      'Password policy audit (NIST 800-63B)',
      'Reports with evidence & remediation',
    ],
    view: 'cyber-hack',
  },
  {
    id: 'grey',
    name: 'Grey hat (research)',
    color: '#94a3b8',
    text: 'Responsible research — only in your own labs.',
    items: [
      'Container labs: Juice Shop, DVWA, WebGoat',
      'Injection detection probes at deep intensity',
      'Responsible disclosure via security.txt',
    ],
    view: 'cyber-lab',
  },
  {
    id: 'yellow',
    name: 'Yellow hat (learning & intel)',
    color: '#facc15',
    text: 'Learn, practise and research threats.',
    items: [
      '13 courses · 42 lessons · quizzes & certificates',
      '10 CTF challenges',
      'Command library, subnet calculator & terminal',
    ],
    view: 'cyber-academy',
  },
  {
    id: 'black',
    name: 'Black hat awareness',
    color: '#f43f5e',
    text: 'Understand attackers to defend — no offensive capability.',
    items: [
      'Static malware & ransomware behaviour analysis',
      'Phishing investigation',
      'ATT&CK mapping & attack chains',
    ],
    view: 'cyber-hack',
  },
]

export function CyberAcademy({ go }) {
  const { data, setData } = useCyberData('/api/cyber/academy', { events: false })
  const { data: cat } = useCyberData('/api/cyber/catalog', { events: false })
  const { data: findings } = useCyberData('/api/cyber/findings?limit=1000')
  const [answers, setAnswers] = useState({})
  const [busy, setBusy] = useState('')
  const hit = useMemo(() => {
    const m = {}
    for (const f of findings || []) for (const a of f.attack || []) m[a.id] = (m[a.id] || 0) + 1
    return m
  }, [findings])
  const submit = async (c) => {
    setBusy(c.id)
    try {
      const r = await api(`/api/cyber/academy/ctf/${c.id}`, { method: 'POST', json: { answer: answers[c.id] || '' } })
      setData(r)
      r.correct ? toast.ok(`Correct! +${c.points}`) : toast.err('Not quite — try again.')
    } catch (e) {
      toast.err(e)
    } finally {
      setBusy('')
    }
  }
  const tactics = cat?.tactics || []
  const chain = tactics.filter((t) => (cat?.attack || []).some((a) => a.tactic === t && hit[a.id]))
  return (
    <CyberFrame
      view="cyber-academy"
      go={go}
      title="Academy, CTF & threat intelligence"
      actions={
        data && (
          <span className="cy-row">
            <Award size={16} style={{ color: 'var(--cy-yellow)' }} />
            <b className="mono">
              {data.points}/{data.max_points}
            </b>
            <small className="cy-dim">points</small>
          </span>
        )
      }
    >
      <div className="cy-grid four" style={{ marginBottom: 14 }}>
        {MODES.map((m) => (
          <div key={m.id} className="mode-card cy-panel" style={{ borderColor: `${m.color}55` }}>
            <h4 style={{ color: ink(m.color) }}>{m.name}</h4>
            <small className="cy-dim">{m.text}</small>
            <ul>
              {m.items.map((i) => (
                <li key={i}>{i}</li>
              ))}
            </ul>
            <button className="cy-btn sm" style={{ marginTop: 8 }} onClick={() => go(m.view)}>
              Open
            </button>
          </div>
        ))}
      </div>
      <div style={{ marginBottom: 14 }}>
        <CourseCatalog data={data} setData={setData} go={go} />
      </div>
      <div className="cy-grid wide">
        <div className="cy-col">
          <Panel title="MITRE ATT&CK — techniques seen in your findings" icon={Layers} className="glow">
            <div className="attack-matrix">
              {tactics.map((t) => (
                <div className="attack-col" key={t}>
                  <h4>{t}</h4>
                  {(cat?.attack || [])
                    .filter((a) => a.tactic === t)
                    .map((a) => (
                      <a
                        key={a.id}
                        className={`attack-cell ${hit[a.id] ? 'hit' : ''}`}
                        style={{ display: 'block', color: 'inherit', textDecoration: 'none' }}
                        href={`https://attack.mitre.org/techniques/${a.id.replace('.', '/')}/`}
                        target="_blank"
                        rel="noreferrer"
                        title={hit[a.id] ? `${hit[a.id]} finding(s)` : ''}
                      >
                        <span className="mono">{a.id}</span> {a.name}
                        {hit[a.id] ? ` (${hit[a.id]})` : ''}
                      </a>
                    ))}
                </div>
              ))}
            </div>
          </Panel>
        </div>
        <div className="cy-col">
          <Panel title="Capture the flag" icon={Flag} className="glow">
            {(data?.ctf || []).map((c) => (
              <div className="finding" key={c.id}>
                <div className="cy-row">
                  {c.solved ? <CheckCircle2 size={15} color="#22e58b" /> : <Flag size={15} className="cy-dim" />}
                  <b style={{ flex: 1 }}>{c.title}</b>
                  <span className="tag">{c.category}</span>
                  <span className="mono cy-small">{c.points} pts</span>
                </div>
                <pre style={{ margin: '6px 0' }}>{c.prompt}</pre>
                <small className="cy-dim">
                  <Lightbulb size={11} /> {c.hint}
                </small>
                {!c.solved && (
                  <form
                    className="cy-row"
                    style={{ marginTop: 6 }}
                    onSubmit={(e) => {
                      e.preventDefault()
                      void submit(c)
                    }}
                  >
                    <input
                      className="cy-input mono"
                      style={{ flex: 1 }}
                      value={answers[c.id] || ''}
                      onChange={(e) => setAnswers((a) => ({ ...a, [c.id]: e.target.value }))}
                      placeholder="answer / flag"
                    />
                    <button className="cy-btn sm primary" disabled={busy === c.id}>
                      {busy === c.id ? <Loader2 size={13} className="spin" /> : 'Submit'}
                    </button>
                  </form>
                )}
              </div>
            ))}
          </Panel>
          <Panel title="Attack chain from your findings" icon={ShieldCheck}>
            {chain.length === 0 ? (
              <div className="cy-empty">Findings mapped to ATT&CK tactics appear here as a kill chain.</div>
            ) : (
              <div className="steps">
                {chain.map((t, i) => (
                  <div className="step done" key={t}>
                    <span className="dot">{i + 1}</span>
                    {t}
                    <small>
                      {(cat?.attack || [])
                        .filter((a) => a.tactic === t && hit[a.id])
                        .map((a) => a.id)
                        .join(', ')}
                    </small>
                  </div>
                ))}
              </div>
            )}
          </Panel>
        </div>
      </div>
    </CyberFrame>
  )
}
