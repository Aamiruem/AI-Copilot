import { AlertTriangle, FileUp, FlaskConical, Loader2, Play, RefreshCw, Trash2, Wand2 } from 'lucide-react'
import { useCallback, useEffect, useRef, useState } from 'react'
import { PageHeader } from '../components/PageHeader'
import { api } from '../lib/api'
import { timeAgo } from '../lib/agents'
import { live } from '../lib/live'
import { toast } from '../lib/toast'

const pct = (v) => (v == null ? '—' : `${(v * 100).toFixed(1)}%`)

/** ML Studio: train on real data, read honest metrics, make explained predictions, keep versions and history. */
export function MlStudio() {
  const [status, setStatus] = useState(null)
  const [uploads, setUploads] = useState([])
  const [models, setModels] = useState([])
  const [selected, setSelected] = useState(null)
  const [error, setError] = useState('')

  const load = useCallback(() => {
    Promise.all([api('/api/ml/status'), api('/api/ml/datasets'), api('/api/ml/models')])
      .then(([s, d, m]) => {
        setStatus(s)
        setUploads(d)
        setModels(m)
        setError('')
      })
      .catch((e) => setError(e.message))
  }, [])
  useEffect(() => {
    load()
    return live.on('ml_model', load)
  }, [load])
  useEffect(() => {
    if (!models.some((m) => m.status === 'training')) return undefined
    const t = setInterval(() => !document.hidden && load(), 2500)
    return () => clearInterval(t)
  }, [models, load])

  return (
    <div className="page">
      <PageHeader id="ml" />
      {error && <div className="alert">{error}</div>}
      {status && !status.available && (
        <div className="banner static">
          <AlertTriangle size={15} />{' '}
          <span>{status.detail} Training and predictions are unavailable on this server.</span>
        </div>
      )}
      <div className="grid-2 case-grid">
        <TrainPanel
          status={status}
          uploads={uploads}
          onUploaded={load}
          onTrained={(m) => {
            load()
            setSelected(m.id)
          }}
        />
        <section className="panel stack">
          <h3>Your models</h3>
          {models.length === 0 ? (
            <p className="muted">No models yet. Train one on a built-in dataset to see real metrics in seconds.</p>
          ) : (
            <ul className="case-list">
              {models.map((m) => (
                <li key={m.id}>
                  <button className={selected === m.id ? 'on' : ''} onClick={() => setSelected(m.id)}>
                    <FlaskConical size={16} />
                    <span>
                      <b>
                        {m.name} · v{m.version}
                      </b>
                      <small className="muted">
                        {m.algorithm_label} · {m.task} · {timeAgo(m.created_at)}
                      </small>
                    </span>
                    {m.status === 'training' ? (
                      <span className="chip tiny cyan">
                        <Loader2 size={10} className="spin" /> training
                      </span>
                    ) : m.status === 'failed' ? (
                      <span className="chip tiny red">failed</span>
                    ) : (
                      <span className="chip tiny green">
                        {m.task === 'classification' ? `acc ${pct(m.metrics.accuracy)}` : `R² ${m.metrics.r2}`}
                      </span>
                    )}
                  </button>
                </li>
              ))}
            </ul>
          )}
        </section>
      </div>
      {selected && (
        <ModelDetail
          id={selected}
          onChanged={load}
          onDeleted={() => {
            setSelected(null)
            load()
          }}
          onOpen={setSelected}
        />
      )}
    </div>
  )
}

function TrainPanel({ status, uploads, onUploaded, onTrained }) {
  const [dataset, setDataset] = useState('builtin:breast_cancer')
  const [preview, setPreview] = useState(null)
  const [target, setTarget] = useState('')
  const [algorithm, setAlgorithm] = useState('auto')
  const [name, setName] = useState('')
  const [busy, setBusy] = useState(false)
  const fileRef = useRef(null)

  useEffect(() => {
    setPreview(null)
    api(`/api/ml/datasets/preview?dataset=${encodeURIComponent(dataset)}`)
      .then((p) => {
        setPreview(p)
        setTarget(p.suggested_target)
      })
      .catch((e) => setPreview({ error: e.message }))
  }, [dataset])

  const builtin = status?.datasets.find((d) => d.id === dataset)
  const targetCol = preview?.columns?.find((c) => c.name === target)
  const task =
    builtin?.task ||
    (targetCol &&
    (targetCol.kind === 'categorical' || (targetCol.max - targetCol.min <= 9 && Number.isInteger(targetCol.min)))
      ? 'classification'
      : 'regression')
  const algos = status?.algorithms?.[task] || {}

  async function upload(file) {
    const form = new FormData()
    form.append('file', file)
    try {
      const r = await api('/api/ml/datasets', { method: 'POST', form })
      toast.ok(`${r.name}: ${r.rows} rows`)
      onUploaded()
      setDataset(r.id)
    } catch (e) {
      toast.err(e)
    }
  }

  async function train(e) {
    e.preventDefault()
    setBusy(true)
    try {
      const m = await api('/api/ml/models', {
        method: 'POST',
        json: { name: name || builtin?.title || dataset.split(':')[1], dataset, target, algorithm },
      })
      toast.ok('Training started')
      onTrained(m)
    } catch (err) {
      toast.err(err)
    } finally {
      setBusy(false)
    }
  }

  return (
    <form className="panel stack" onSubmit={train}>
      <h3>Train a model</h3>
      <label className="field">
        Dataset
        <select value={dataset} onChange={(e) => setDataset(e.target.value)}>
          <optgroup label="Published datasets">
            {(status?.datasets || []).map((d) => (
              <option key={d.id} value={d.id}>
                {d.title} ({d.task})
              </option>
            ))}
          </optgroup>
          {uploads.length > 0 && (
            <optgroup label="Your uploads">
              {uploads.map((d) => (
                <option key={d.id} value={d.id}>
                  {d.name}
                </option>
              ))}
            </optgroup>
          )}
        </select>
      </label>
      <div>
        <input
          ref={fileRef}
          type="file"
          accept=".csv,text/csv"
          hidden
          onChange={(e) => e.target.files[0] && void upload(e.target.files[0])}
        />
        <button type="button" className="btn ghost sm" onClick={() => fileRef.current?.click()}>
          <FileUp size={15} /> Upload your CSV (max 5 MB)
        </button>
      </div>
      {builtin && (
        <p className="muted small" style={{ margin: 0 }}>
          Source: {builtin.citation} {builtin.note && <b>{builtin.note}</b>}
        </p>
      )}
      {preview?.error && <div className="alert">{preview.error}</div>}
      {preview?.columns && (
        <>
          <p className="small" style={{ margin: 0 }}>
            {preview.rows.toLocaleString()} rows · {preview.columns.length} columns ·{' '}
            {preview.columns.reduce((a, c) => a + c.missing, 0)} missing values
          </p>
          <div className="form-grid">
            <label className="field">
              Predict (target column)
              <select value={target} onChange={(e) => setTarget(e.target.value)} disabled={!!builtin}>
                {preview.columns.map((c) => (
                  <option key={c.name} value={c.name}>
                    {c.name}
                  </option>
                ))}
              </select>
            </label>
            <label className="field">
              Algorithm ({task})
              <select value={algorithm} onChange={(e) => setAlgorithm(e.target.value)}>
                <option value="auto">Auto (random forest)</option>
                {Object.entries(algos).map(([id, label]) => (
                  <option key={id} value={id}>
                    {label}
                  </option>
                ))}
              </select>
            </label>
          </div>
          <details>
            <summary className="small">Explore the data (EDA)</summary>
            <div className="table-wrap">
              <table className="table small">
                <thead>
                  <tr>
                    <th>Column</th>
                    <th>Type</th>
                    <th>Missing</th>
                    <th>Distribution</th>
                  </tr>
                </thead>
                <tbody>
                  {preview.columns.map((c) => (
                    <tr key={c.name}>
                      <td>{c.name}</td>
                      <td>{c.kind}</td>
                      <td>{c.missing}</td>
                      <td className="muted">
                        {c.kind === 'numeric'
                          ? `min ${c.min} · median ${c.median} · max ${c.max}`
                          : (c.top || []).map(([v, n]) => `${v} (${n})`).join(', ')}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </details>
        </>
      )}
      <label className="field">
        Model name
        <input
          value={name}
          maxLength={120}
          placeholder={builtin?.title || 'My model'}
          onChange={(e) => setName(e.target.value)}
        />
      </label>
      <button className="btn primary" disabled={busy || !status?.available || !target}>
        {busy ? <Loader2 size={16} className="spin" /> : <Play size={16} />} Train and evaluate
      </button>
    </form>
  )
}

function ModelDetail({ id, onChanged, onDeleted, onOpen }) {
  const [m, setM] = useState(null)
  const [inputs, setInputs] = useState({})
  const [result, setResult] = useState(null)
  const [history, setHistory] = useState([])
  const [busy, setBusy] = useState(false)
  const [confirm, setConfirm] = useState(false)

  const load = useCallback(() => {
    api(`/api/ml/models/${id}`)
      .then((d) => {
        setM(d)
        if (d.status === 'ready') {
          setInputs((cur) =>
            Object.keys(cur).length
              ? cur
              : Object.fromEntries(d.features.map((f) => [f.name, f.kind === 'numeric' ? f.median : f.mode])),
          )
          api(`/api/ml/models/${id}/predictions`)
            .then(setHistory)
            .catch(() => {})
        }
      })
      .catch((e) => toast.err(e))
  }, [id])
  useEffect(() => {
    setInputs({})
    setResult(null)
    load()
  }, [load])
  useEffect(() => {
    if (m?.status !== 'training') return undefined
    const t = setInterval(() => !document.hidden && load(), 2500)
    return () => clearInterval(t)
  }, [m?.status, load])

  async function predict(e) {
    e.preventDefault()
    setBusy(true)
    try {
      setResult(await api(`/api/ml/models/${id}/predict`, { method: 'POST', json: { inputs } }))
      load()
    } catch (err) {
      toast.err(err)
    } finally {
      setBusy(false)
    }
  }

  async function retrain() {
    try {
      const v = await api(`/api/ml/models/${id}/retrain`, { method: 'POST' })
      toast.ok(`Training version ${v.version}`)
      onChanged()
      onOpen(v.id)
    } catch (e) {
      toast.err(e)
    }
  }

  async function remove() {
    try {
      await api(`/api/ml/models/${id}`, { method: 'DELETE' })
      toast.ok('Model deleted')
      onDeleted()
    } catch (e) {
      toast.err(e)
    }
  }

  if (!m) return <div className="skeleton" style={{ height: 200 }} />
  const met = m.metrics || {}
  const cls = m.task === 'classification'
  const maxImp = Math.max(0.0001, ...(met.feature_importance || []).map((f) => Math.abs(f.importance)))
  return (
    <section className="panel stack">
      <div className="panel-head">
        <h3>
          {m.name} · version {m.version}
        </h3>
        <div className="row" style={{ gap: 6 }}>
          <button className="btn ghost sm" onClick={() => void retrain()} disabled={m.status === 'training'}>
            <RefreshCw size={14} /> Retrain (new version)
          </button>
          {confirm ? (
            <>
              <button className="btn danger sm" onClick={() => void remove()}>
                Delete
              </button>
              <button className="btn ghost sm" onClick={() => setConfirm(false)}>
                Keep
              </button>
            </>
          ) : (
            <button className="icon-btn" aria-label="Delete model" onClick={() => setConfirm(true)}>
              <Trash2 size={16} />
            </button>
          )}
        </div>
      </div>
      {m.status === 'training' && (
        <p className="muted">
          <Loader2 size={14} className="spin" /> Training and evaluating…
        </p>
      )}
      {m.status === 'failed' && <div className="alert">{m.error}</div>}
      {m.status === 'ready' && (
        <>
          <p className="muted small" style={{ margin: 0 }}>
            {m.algorithm_label} on {m.rows.toLocaleString()} rows · measured on {met.test_rows} held-out rows never used
            in training · {met.cv_folds}-fold cross-validation {met.cv_metric} {met.cv_mean} ± {met.cv_std}
          </p>
          <div className="kpi-grid">
            {cls ? (
              <>
                <Metric label="Accuracy" value={pct(met.accuracy)} sub={`baseline ${pct(met.baseline_accuracy)}`} />
                <Metric label="F1 (macro)" value={met.f1_macro} />
                <Metric label="Precision" value={met.precision_macro} />
                <Metric label="Recall" value={met.recall_macro} />
                {met.roc_auc != null && <Metric label="ROC AUC" value={met.roc_auc} />}
              </>
            ) : (
              <>
                <Metric label="R²" value={met.r2} />
                <Metric label="MAE" value={met.mae} sub={`baseline ${met.baseline_mae}`} />
                <Metric label="RMSE" value={met.rmse} />
              </>
            )}
          </div>
          {cls && met.accuracy <= met.baseline_accuracy && (
            <div className="alert">
              This model is no better than always guessing the most common class. Do not rely on it.
            </div>
          )}
          {!cls && met.mae >= met.baseline_mae && (
            <div className="alert">This model is no better than predicting the average. Do not rely on it.</div>
          )}
          <div className="grid-2">
            {cls && (
              <div>
                <h4 className="trace-h">Confusion matrix (rows = actual, columns = predicted)</h4>
                <div className="table-wrap">
                  <table className="table small">
                    <thead>
                      <tr>
                        <th />
                        {met.labels.map((l) => (
                          <th key={l}>{l}</th>
                        ))}
                      </tr>
                    </thead>
                    <tbody>
                      {met.confusion_matrix.map((row, i) => (
                        <tr key={met.labels[i]}>
                          <th scope="row">{met.labels[i]}</th>
                          {row.map((n, j) => (
                            <td key={j} className={i === j ? 'green-t' : n ? 'red-t' : 'muted'}>
                              {n}
                            </td>
                          ))}
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </div>
            )}
            <div>
              <h4 className="trace-h">Most important inputs (permutation importance)</h4>
              <ul className="bar-list">
                {(met.feature_importance || []).slice(0, 8).map((f) => (
                  <li key={f.feature}>
                    <span>{f.feature}</span>
                    <span className="bar" title={String(f.importance)}>
                      <i style={{ width: `${(Math.abs(f.importance) / maxImp) * 100}%` }} />
                    </span>
                    <small className="muted">{f.importance}</small>
                  </li>
                ))}
              </ul>
            </div>
          </div>

          <form className="stack" onSubmit={predict}>
            <h4 className="trace-h">
              <Wand2 size={13} /> Make a prediction
            </h4>
            <div className="form-grid predict-grid">
              {m.features.map((f) => (
                <label key={f.name} className="field">
                  <span title={f.name}>{f.name}</span>
                  {f.kind === 'numeric' ? (
                    <input
                      type="number"
                      step="any"
                      value={inputs[f.name] ?? ''}
                      onChange={(e) =>
                        setInputs({ ...inputs, [f.name]: e.target.value === '' ? '' : Number(e.target.value) })
                      }
                    />
                  ) : (
                    <select
                      value={inputs[f.name] ?? ''}
                      onChange={(e) => setInputs({ ...inputs, [f.name]: e.target.value })}
                    >
                      {f.values.map((v) => (
                        <option key={v}>{v}</option>
                      ))}
                    </select>
                  )}
                  {f.kind === 'numeric' && (
                    <small className="muted">
                      seen: {+f.min.toFixed(3)} – {+f.max.toFixed(3)}
                    </small>
                  )}
                </label>
              ))}
            </div>
            <div>
              <button className="btn primary" disabled={busy}>
                {busy ? <Loader2 size={16} className="spin" /> : <Wand2 size={16} />} Predict
              </button>
            </div>
          </form>
          {result && (
            <div className="review pass">
              <b>
                Prediction: {String(result.prediction)}
                {result.confidence != null && ` · confidence ${pct(result.confidence)}`}
              </b>
              {result.warnings.map((w) => (
                <p key={w} className="amber-t small" style={{ margin: '4px 0 0' }}>
                  <AlertTriangle size={12} /> {w}
                </p>
              ))}
              <p className="small muted" style={{ margin: '6px 0 2px' }}>
                {result.explanation_note}
              </p>
              {result.explanation.every((e) => e.effect === 0) && (
                <p className="small muted" style={{ margin: 0 }}>
                  Every input is at a typical value, so no single input moves the result. Change an input to see its
                  effect.
                </p>
              )}
              <ul className="small">
                {result.explanation.map((e) => (
                  <li key={e.feature}>
                    {e.feature}: {e.effect > 0 ? '+' : ''}
                    {e.effect}
                  </li>
                ))}
              </ul>
            </div>
          )}
          <h4 className="trace-h">
            Monitoring · {m.monitoring.predictions} prediction(s)
            {m.monitoring.warning_rate != null && ` · ${pct(m.monitoring.warning_rate)} with unusual inputs`}
          </h4>
          {history.length > 0 && (
            <div className="table-wrap">
              <table className="table small">
                <thead>
                  <tr>
                    <th>When</th>
                    <th>Prediction</th>
                    <th>Confidence</th>
                    <th>Warnings</th>
                  </tr>
                </thead>
                <tbody>
                  {history.slice(0, 10).map((h) => (
                    <tr key={h.id}>
                      <td>{timeAgo(h.created_at)}</td>
                      <td>{String(h.output.prediction)}</td>
                      <td>{h.output.confidence != null ? pct(h.output.confidence) : '—'}</td>
                      <td>{h.output.warnings?.length || 0}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </>
      )}
      {m.versions?.length > 1 && (
        <p className="small muted">
          Versions:{' '}
          {m.versions.map((v) => (
            <button key={v.id} className="link-btn" onClick={() => onOpen(v.id)} style={{ marginRight: 8 }}>
              v{v.version} (
              {v.status === 'ready'
                ? v.task === 'classification'
                  ? pct(v.metrics.accuracy)
                  : `R² ${v.metrics.r2}`
                : v.status}
              )
            </button>
          ))}
        </p>
      )}
    </section>
  )
}

function Metric({ label, value, sub }) {
  return (
    <div className="kpi-tile">
      <small>{label}</small>
      <b>{value ?? '—'}</b>
      {sub && <small className="muted">{sub}</small>}
    </div>
  )
}
