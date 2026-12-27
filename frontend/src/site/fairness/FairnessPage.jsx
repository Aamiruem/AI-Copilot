// AI Fairness Checker: a free public page (and an Autopilot app) that tests a dataset or a model's decisions for
// bias against groups of people and offers fixes with before/after numbers. Everything runs in the browser.
import {
  BadgeCheck,
  CircleAlert,
  Download,
  FileSpreadsheet,
  FlaskConical,
  Gauge,
  Lock,
  RefreshCw,
  Scale,
  ShieldCheck,
  Sparkles,
  Upload,
  Wand2,
  XCircle,
} from 'lucide-react'
import { useEffect, useMemo, useRef, useState } from 'react'
import { breadcrumbLd, useSeo } from '../../lib/seo'
import { PageTop, crumbs } from '../common'
import {
  LIMITS,
  METRICS,
  analyze,
  groupThresholds,
  guessFavorable,
  inspect,
  parseCsv,
  repair,
  reportJson,
  resample,
  reweigh,
  sampleLoans,
  toCsv,
} from './fairness'
import './fairness.css'

const TITLE = 'AI Fairness Checker: test a model or dataset for bias'
const DESCRIPTION =
  'Free AI bias checker. Upload a CSV and see in seconds whether your model or data treats groups of people unfairly: disparate impact, equal opportunity and 7 more fairness metrics, with fixes. Runs in your browser.'

export const FAQ = [
  [
    'Is my data uploaded anywhere?',
    'No. The file is read and analysed inside your browser. Nothing is sent to a server, so it works with confidential data and even offline once the page has loaded.',
  ],
  [
    'What file do I need?',
    'A CSV (or TSV) with one row per person: the real outcome (for example repaid yes/no), the group to compare (for example gender or age) and, to test a model, its decision or score. Up to 500,000 rows.',
  ],
  [
    'What does a score of 0.8 mean?',
    'Each check compares a group with the reference group as a ratio from 0 to 1, where 1 means equal treatment. The four-fifths rule used in US hiring guidance treats less than 0.8 as a warning sign of adverse impact.',
  ],
  [
    'Which fairness metric should I use?',
    'It depends on the harm. If being wrongly refused hurts most (loans, jobs), watch equal opportunity. If being wrongly flagged hurts most (fraud, policing), watch predictive equality. Statistical parity looks at outcomes alone. No model can satisfy every metric at once, so pick the ones that match the decision.',
  ],
  [
    'How do the fixes work?',
    'Reweighing and resampling rebalance the training data; the disparate impact remover evens out how number columns are spread across groups; group thresholds pick a score cut-off per group. You download the fixed file, retrain or apply it, and check again.',
  ],
  [
    'Where do the methods come from?',
    'The metrics and mitigation methods follow EqualityML by Equality AI (Apache-2.0), with reweighing by Kamiran and Calders and the disparate impact remover by Feldman et al., re-implemented to run in the browser.',
  ],
]

/** The public page: tool first, then the explanations search engines and first-time visitors need. */
export default function FairnessPage() {
  useSeo({
    title: TITLE,
    description: DESCRIPTION,
    path: '/fairness',
    jsonLd: [
      breadcrumbLd(crumbs('AI Fairness Checker', '/fairness')),
      {
        '@context': 'https://schema.org',
        '@type': 'WebApplication',
        name: 'AI Fairness Checker',
        applicationCategory: 'BusinessApplication',
        operatingSystem: 'Any (runs in the browser)',
        offers: { '@type': 'Offer', price: '0', priceCurrency: 'USD' },
        description: DESCRIPTION,
      },
      {
        '@context': 'https://schema.org',
        '@type': 'FAQPage',
        mainEntity: FAQ.map(([q, a]) => ({
          '@type': 'Question',
          name: q,
          acceptedAnswer: { '@type': 'Answer', text: a },
        })),
      },
    ],
  })
  return (
    <>
      <PageTop
        eyebrow="Free tool · runs in your browser"
        title="AI Fairness Checker"
        sub="Find out in seconds whether an AI model or a dataset treats groups of people unfairly, then fix it. Your file never leaves your device."
        crumbs={crumbs('AI Fairness Checker', '/fairness')}
      >
        <ul className="fz-trust" aria-label="Highlights">
          <li>
            <Lock size={15} /> Private: nothing is uploaded
          </li>
          <li>
            <Gauge size={15} /> 9 fairness metrics
          </li>
          <li>
            <Wand2 size={15} /> 4 fixes with before and after
          </li>
        </ul>
      </PageTop>
      <section className="site-wrap">
        <FairnessTool />
      </section>
      <FairnessGuide />
    </>
  )
}

/** The checker itself; also used inside Autopilot. */
export function FairnessTool() {
  const [table, setTable] = useState(null)
  const [name, setName] = useState('')
  const [opts, setOpts] = useState({})
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const [drag, setDrag] = useState(false)
  const [fix, setFix] = useState(null)
  const fileRef = useRef(null)

  const info = useMemo(() => (table ? inspect(table) : null), [table])
  const report = useMemo(() => {
    if (!table || !opts.target || !opts.group) return null
    try {
      return { ok: analyze(table, opts) }
    } catch (e) {
      return { error: e.message }
    }
  }, [table, opts])
  useEffect(() => setFix(null), [table, opts])

  const load = (t, label) => {
    const i = inspect(t)
    setTable(t)
    setName(label)
    setError('')
    const tcol = i.columns.find((c) => c.name === i.guess.target)
    setOpts({ ...i.guess, threshold: 0.5, favorable: tcol ? guessFavorable(tcol.values) : undefined })
  }
  const open = async (file) => {
    if (!file) return
    if (file.size > LIMITS.bytes) return setError('The file is larger than 50 MB. Use a sample of the rows.')
    setBusy(true)
    setError('')
    await new Promise((r) => setTimeout(r, 30)) // let the spinner paint before parsing a large file
    try {
      load(parseCsv(await file.text()), file.name)
    } catch (e) {
      setError(e.message)
    } finally {
      setBusy(false)
    }
  }
  const set = (k) => (e) =>
    setOpts((o) => ({
      ...o,
      [k]: e.target.value || undefined,
      ...(k === 'group' ? { privileged: undefined } : {}),
      ...(k === 'target' ? { favorable: undefined } : {}),
    }))

  if (!table)
    return (
      <div
        className={`fz-drop ${drag ? 'on' : ''}`}
        onDragOver={(e) => {
          e.preventDefault()
          setDrag(true)
        }}
        onDragLeave={() => setDrag(false)}
        onDrop={(e) => {
          e.preventDefault()
          setDrag(false)
          void open(e.dataTransfer.files?.[0])
        }}
      >
        <FileSpreadsheet size={40} aria-hidden="true" />
        <h2>Check a dataset or a model for bias</h2>
        <p className="muted">
          Drop a CSV here, or choose a file. One row per person: the real outcome, a group column such as gender or age
          and, optionally, the model's decision or score.
        </p>
        <div className="fz-actions">
          <button className="btn primary" onClick={() => fileRef.current?.click()} disabled={busy}>
            {busy ? <RefreshCw size={16} className="spin" /> : <Upload size={16} />}{' '}
            {busy ? 'Reading…' : 'Choose a CSV file'}
          </button>
          <button
            className="btn ghost"
            onClick={() => load(sampleLoans(), 'sample-loans.csv (synthetic)')}
            disabled={busy}
          >
            <FlaskConical size={16} /> Try a sample loan dataset
          </button>
        </div>
        <input
          ref={fileRef}
          type="file"
          accept=".csv,.tsv,.txt,text/csv"
          hidden
          onChange={(e) => {
            void open(e.target.files?.[0])
            e.target.value = ''
          }}
        />
        {error && (
          <p className="fz-error" role="alert">
            <XCircle size={15} /> {error}
          </p>
        )}
        <small className="muted">
          <Lock size={13} /> The file is read in this browser tab and never uploaded.
        </small>
      </div>
    )

  const cols = info.columns
  const binary = cols.filter((c) => c.binary)
  const numeric = cols.filter((c) => c.numeric && c.distinct > 2)
  const targetCol = cols.find((c) => c.name === opts.target)
  const r = report?.ok

  return (
    <div className="fz">
      <div className="fz-file">
        <FileSpreadsheet size={18} />
        <b>{name}</b>
        <span className="muted">
          {table.rows.length.toLocaleString()} rows · {table.headers.length} columns
        </span>
        <button className="btn ghost sm" onClick={() => setTable(null)}>
          Use another file
        </button>
      </div>

      <form className="fz-setup" onSubmit={(e) => e.preventDefault()} aria-label="What to check">
        <Pick
          label="Real outcome"
          hint="What actually happened"
          value={opts.target}
          onChange={set('target')}
          options={binary}
        />
        {targetCol && (
          <label>
            <span>Good outcome</span>
            <select value={opts.favorable || r?.favorable || ''} onChange={set('favorable')}>
              {targetCol.values.map((v) => (
                <option key={v}>{v}</option>
              ))}
            </select>
          </label>
        )}
        <Pick
          label="Group to compare"
          hint="Gender, age, region…"
          value={opts.group}
          onChange={set('group')}
          options={cols.filter((c) => c.name !== opts.target && c.distinct >= 2)}
        />
        {r && (
          <label>
            <span>Reference group</span>
            <select value={opts.privileged || r.privileged} onChange={set('privileged')}>
              {r.groups.map((g) => (
                <option key={g.group}>{g.group}</option>
              ))}
            </select>
          </label>
        )}
        <Pick
          label="Model decision"
          hint="Optional"
          value={opts.prediction}
          onChange={set('prediction')}
          options={binary.filter((c) => c.name !== opts.target)}
          optional
        />
        <Pick
          label="Model score"
          hint="Optional, 0 to 1"
          value={opts.score}
          onChange={set('score')}
          options={numeric}
          optional
        />
        {opts.score && !opts.prediction && (
          <label>
            <span>Score cut-off</span>
            <input type="number" min="0" max="1" step="0.01" value={opts.threshold} onChange={set('threshold')} />
          </label>
        )}
      </form>

      {report?.error && (
        <p className="fz-error" role="alert">
          <CircleAlert size={15} /> {report.error}
        </p>
      )}
      {!report && <p className="muted">Choose the real outcome and the group to compare.</p>}

      {r && <Report r={r} />}
      {r && (
        <div className="fz-export">
          <button className="btn" onClick={() => downloadReport(r, opts, name)}>
            <Download size={15} /> Download report (JSON)
          </button>
          <span className="muted small">
            Numbers only, no rows from your file. Import it into an AI audit register to keep a record.
          </span>
        </div>
      )}
      {r && r.fixes.length > 0 && <Fixes r={r} table={table} opts={opts} fix={fix} setFix={setFix} name={name} />}
      {r && r.fixes.length === 0 && r.total > 0 && (
        <p className="fz-good">
          <BadgeCheck size={18} /> Every check is at 0.8 or above for these columns. Keep checking after each retrain.
        </p>
      )}
    </div>
  )
}

function Pick({ label, hint, value, onChange, options, optional }) {
  return (
    <label>
      <span>
        {label} <small>{hint}</small>
      </span>
      <select value={value || ''} onChange={onChange}>
        <option value="">{optional ? 'None' : 'Choose…'}</option>
        {options.map((c) => (
          <option key={c.name} value={c.name}>
            {c.name}
          </option>
        ))}
      </select>
    </label>
  )
}

const pct = (v) => (v == null ? '–' : `${(v * 100).toFixed(1)}%`)
const num = (v) => (v == null ? '–' : v.toFixed(2))
const WORD = { pass: 'Fair', watch: 'Watch', fail: 'Biased', na: 'No data' }

function Report({ r }) {
  const shown = r.metrics.filter((m) => m.value != null)
  const worst = shown.length ? shown.reduce((a, b) => (b.value < a.value ? b : a)) : null
  const tone = r.passed === r.total ? 'pass' : worst?.verdict || 'na'
  const small = r.groups.filter((g) => g.small)
  return (
    <>
      <div className={`fz-head ${tone}`} role="status">
        <div className="fz-ring" style={{ '--p': r.total ? r.passed / r.total : 0 }}>
          <b>
            {r.passed}/{r.total}
          </b>
          <small>checks fair</small>
        </div>
        <div>
          <h2>
            {tone === 'pass' ? (
              <>
                <ShieldCheck size={20} /> No bias found at the 0.8 line
              </>
            ) : (
              <>
                <Scale size={20} /> Biggest gap: {worst.name}. {worst.worstGroup} scores {num(worst.value)} against{' '}
                {r.privileged} (1.00 is equal)
              </>
            )}
          </h2>
          <p className="muted">
            Good outcome: <b>{r.favorable}</b>
            {r.predFavorable ? (
              <>
                {' '}
                · model says yes when <b>{r.predFavorable}</b>
              </>
            ) : null}{' '}
            · reference group: <b>{r.privileged}</b> · {r.rows.toLocaleString()} rows used
            {r.skipped ? ` (${r.skipped.toLocaleString()} with blanks skipped)` : ''}.
          </p>
          {small.length > 0 && (
            <p className="fz-warnline">
              <CircleAlert size={14} /> Few rows for {small.map((g) => `${g.group} (${g.n})`).join(', ')}: treat those
              numbers with care.
            </p>
          )}
        </div>
      </div>

      <div className="fz-tablewrap">
        <table className="fz-groups">
          <caption className="sr-only">Results per group</caption>
          <thead>
            <tr>
              <th scope="col">Group</th>
              <th scope="col">Rows</th>
              <th scope="col">Good outcome in data</th>
              {r.groups[0].selectionRate != null && (
                <>
                  <th scope="col">Model says yes</th>
                  <th scope="col">True positive rate</th>
                  <th scope="col">False positive rate</th>
                  <th scope="col">Accuracy</th>
                </>
              )}
            </tr>
          </thead>
          <tbody>
            {r.groups.map((g) => (
              <tr key={g.group} className={g.group === r.privileged ? 'ref' : ''}>
                <th scope="row">
                  {g.group}
                  {g.group === r.privileged && <small> reference</small>}
                </th>
                <td>{g.n.toLocaleString()}</td>
                <td>{pct(g.baseRate)}</td>
                {g.selectionRate != null && (
                  <>
                    <td>{pct(g.selectionRate)}</td>
                    <td>{pct(g.tpr)}</td>
                    <td>{pct(g.fpr)}</td>
                    <td>{pct(g.acc)}</td>
                  </>
                )}
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      <ul className="fz-metrics">
        {r.metrics.map((m) => (
          <li key={m.id} className={m.verdict}>
            <div className="fz-mhead">
              <b>{m.name}</b>
              <span className={`fz-chip ${m.verdict}`}>{WORD[m.verdict]}</span>
            </div>
            <div className="fz-bar" aria-label={`${m.name}: ${num(m.value)} out of 1`}>
              <i style={{ width: `${Math.max(2, (m.value ?? 0) * 100)}%` }} />
              <em title="0.8 line" />
            </div>
            <p className="fz-val">
              <b>{num(m.value)}</b>
              {m.worstGroup && <span className="muted"> lowest: {m.worstGroup}</span>}
            </p>
            <p className="muted small">{m.about}</p>
          </li>
        ))}
      </ul>
    </>
  )
}

const download = (table, filename) => saveBlob(new Blob([toCsv(table)], { type: 'text/csv;charset=utf-8' }), filename)

const downloadReport = (r, opts, name) => {
  const base = (name || 'dataset').replace(/\s*\(synthetic\)$/, '').replace(/\.(csv|tsv|txt)$/i, '')
  const json = JSON.stringify(reportJson(r, { dataset: name, opts }), null, 2)
  saveBlob(new Blob([json], { type: 'application/json' }), `${base}-fairness-report.json`)
}

const saveBlob = (blob, filename) => {
  const url = URL.createObjectURL(blob)
  const a = document.createElement('a')
  a.href = url
  a.download = filename
  document.body.appendChild(a)
  a.click()
  a.remove()
  setTimeout(() => URL.revokeObjectURL(url), 1000)
}

function Fixes({ r, table, opts, fix, setFix, name }) {
  const apply = (id) => {
    try {
      let out
      let after
      let note = ''
      if (id === 'reweigh') {
        out = reweigh(table, opts)
        after = analyze(table, { ...opts, privileged: r.privileged, weights: out.weights })
        note =
          'Measured with the new weights. Train your model with the fairness_weight column as the sample weight, then check its new decisions here.'
      } else if (id === 'resample') {
        out = resample(table, opts)
        after = analyze(out.table, { ...opts, privileged: r.privileged })
        note = 'The model columns are copied as they were; retrain on this file and check its new decisions.'
      } else if (id === 'repair') {
        out = repair(table, opts)
        after = analyze(out.table, { ...opts, privileged: r.privileged })
        note = `Adjusted: ${out.columns.join(', ')}. Retrain on this file and check its new decisions.`
      } else {
        out = groupThresholds(table, opts, r)
        after = analyze(out.table, {
          ...opts,
          prediction: 'fair_prediction',
          score: undefined,
          privileged: r.privileged,
        })
        note = `Cut-offs: ${Object.entries(out.thresholds)
          .map(([g, t]) => `${g} ${Number(t).toFixed(3)}`)
          .join(', ')}. The fair_prediction column holds the new decisions.`
      }
      setFix({ id, table: out.table, after, note })
    } catch (e) {
      setFix({ id, error: e.message })
    }
  }
  const base = name.replace(/\s*\(synthetic\)$/, '').replace(/\.(csv|tsv|txt)$/i, '')
  return (
    <section className="fz-fixes" aria-labelledby="fz-fix-title">
      <h2 id="fz-fix-title">
        <Sparkles size={18} /> Fix it
      </h2>
      <div className="fz-fixgrid">
        {r.fixes.map((f) => (
          <div key={f.id} className={`fz-fix ${fix?.id === f.id ? 'on' : ''}`}>
            <b>{f.name}</b>
            <p className="muted small">{f.about}</p>
            <button className="btn ghost sm" onClick={() => apply(f.id)}>
              <Wand2 size={14} /> Apply and compare
            </button>
          </div>
        ))}
      </div>
      {fix?.error && (
        <p className="fz-error" role="alert">
          <XCircle size={15} /> {fix.error}
        </p>
      )}
      {fix?.after && (
        <div className="fz-compare" role="status">
          <table>
            <caption className="sr-only">Before and after the fix</caption>
            <thead>
              <tr>
                <th scope="col">Check</th>
                <th scope="col">Before</th>
                <th scope="col">After</th>
              </tr>
            </thead>
            <tbody>
              {METRICS.map((m) => {
                const b = r.metrics.find((x) => x.id === m.id)
                const a = fix.after.metrics.find((x) => x.id === m.id)
                if (!b || b.value == null || !a || a.value == null) return null
                return (
                  <tr key={m.id}>
                    <th scope="row">{m.name}</th>
                    <td className={b.verdict}>{num(b.value)}</td>
                    <td className={a.verdict}>{num(a.value)}</td>
                  </tr>
                )
              })}
            </tbody>
          </table>
          <p className="muted small">{fix.note}</p>
          <button className="btn primary" onClick={() => download(fix.table, `${base}-${fix.id}.csv`)}>
            <Download size={16} /> Download the fixed CSV
          </button>
        </div>
      )}
    </section>
  )
}

/** The explanations below the tool: how it works, what each check means, questions and credits. */
function FairnessGuide() {
  return (
    <section className="site-wrap fz-guide">
      <h2>How it works</h2>
      <ol className="fz-steps">
        <li>
          <b>Load a CSV</b>
          <span>
            One row per person, with the real outcome and the group to compare. Add the model's decision or score to
            test the model too.
          </span>
        </li>
        <li>
          <b>Read the checks</b>
          <span>
            Each check compares every group with the reference group. 1.00 is equal treatment; under 0.80 is a warning
            sign.
          </span>
        </li>
        <li>
          <b>Apply a fix</b>
          <span>See the numbers before and after, download the fixed file, retrain, and check again.</span>
        </li>
      </ol>
      <h2>What the checks mean</h2>
      <dl className="fz-glossary">
        {METRICS.map((m) => (
          <div key={m.id}>
            <dt>{m.name}</dt>
            <dd>{m.about}</dd>
          </div>
        ))}
      </dl>
      <h2>Questions</h2>
      <div className="fz-faq">
        {FAQ.map(([q, a]) => (
          <details key={q}>
            <summary>{q}</summary>
            <p>{a}</p>
          </details>
        ))}
      </div>
      <p className="muted small fz-credit">
        Methods follow{' '}
        <a href="https://github.com/EqualityAI/EqualityML" target="_blank" rel="noopener noreferrer">
          EqualityML by Equality AI
        </a>{' '}
        (Apache-2.0). This tool helps you find and reduce measurable bias; it is not legal advice, and a fair score on
        these checks does not prove a system is fair in every sense.
      </p>
    </section>
  )
}
