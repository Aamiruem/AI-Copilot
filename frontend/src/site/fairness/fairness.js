// AI fairness checks that run entirely in the browser: the file never leaves the visitor's device.
//
// The metrics and bias-mitigation methods follow EqualityML by Equality AI (Apache-2.0,
// https://github.com/EqualityAI/EqualityML): each fairness metric compares a group with the reference
// ("privileged") group as a ratio scaled to 0..1 (x/y, or y/x when that is above 1), so 1 means equal and the
// common four-fifths rule reads as 0.8. Re-implemented here without its Python dependencies. One deliberate
// difference: when both groups have a rate of 0, the ratio is 1 (equal), not 0.

const FAVORABLE_WORDS =
  /^(1|1\.0|yes|y|true|t|approved|accept(ed)?|hired|granted|pass(ed)?|positive|good|admit(ted)?|selected|success)$/i
const PROTECTED_NAMES = /(gender|sex|race|ethnic|religion|caste|age|nationality|disab|marital|region|colou?r)/i
const TARGET_NAMES = /^(y|label|target|outcome|actual|truth|class|approved|hired|default|result|decision|y_true)$/i
const PRED_NAMES = /(pred|prediction|y_hat|yhat|y_pred|model_(label|decision|approved|output))/i
const SCORE_NAMES = /(score|prob|proba|probability|likelihood|confidence|risk)/i

export const LIMITS = { bytes: 50 * 1024 * 1024, rows: 500000, columns: 300 }

// ------------------------------------------------------------------ CSV
/** Parse CSV/TSV/semicolon text (quotes, escaped quotes, CRLF, BOM) into { headers, rows }. */
export function parseCsv(text) {
  let s = String(text || '')
  if (s.charCodeAt(0) === 0xfeff) s = s.slice(1)
  const first = s.slice(0, s.indexOf('\n') === -1 ? s.length : s.indexOf('\n'))
  const delim = [',', ';', '\t'].reduce((a, d) => (count(first, d) > count(first, a) ? d : a), ',')
  const rows = []
  let row = []
  let field = ''
  let quoted = false
  for (let i = 0; i < s.length; i++) {
    const c = s[i]
    if (quoted) {
      if (c === '"') {
        if (s[i + 1] === '"') {
          field += '"'
          i++
        } else quoted = false
      } else field += c
    } else if (c === '"' && field === '') quoted = true
    else if (c === delim) {
      row.push(field)
      field = ''
    } else if (c === '\n' || c === '\r') {
      if (c === '\r' && s[i + 1] === '\n') i++
      row.push(field)
      field = ''
      if (row.some((v) => v !== '')) rows.push(row)
      row = []
      if (rows.length > LIMITS.rows) throw new Error(`More than ${LIMITS.rows.toLocaleString()} rows: use a sample.`)
    } else field += c
  }
  row.push(field)
  if (row.some((v) => v !== '')) rows.push(row)
  if (rows.length < 2) throw new Error('The file needs a header row and at least one data row.')
  const headers = rows[0].map((h, i) => h.trim() || `column_${i + 1}`)
  if (headers.length > LIMITS.columns) throw new Error(`More than ${LIMITS.columns} columns.`)
  const body = rows.slice(1).map((r) => headers.map((_, i) => (r[i] ?? '').trim()))
  return { headers, rows: body, delim }
}

function count(s, ch) {
  return s.split(ch).length - 1
}

/** CSV text for a table (always comma separated, RFC 4180 quoting). */
export function toCsv({ headers, rows }) {
  const q = (v) => {
    const t = String(v ?? '')
    return /[",\r\n]/.test(t) ? `"${t.replace(/"/g, '""')}"` : t
  }
  return [headers, ...rows].map((r) => r.map(q).join(',')).join('\n') + '\n'
}

// ------------------------------------------------------------------ columns
const isNum = (v) => v !== '' && Number.isFinite(Number(v))

/** What each column looks like, and a best guess for the outcome, group, prediction and score columns. */
export function inspect(table) {
  const { headers, rows } = table
  const cols = headers.map((name, i) => {
    const seen = new Map()
    let nums = 0
    let filled = 0
    let min = Infinity
    let max = -Infinity
    for (const r of rows) {
      const v = r[i]
      if (v === '') continue
      filled++
      if (isNum(v)) {
        nums++
        const x = Number(v)
        if (x < min) min = x
        if (x > max) max = x
      }
      if (seen.size <= 50) seen.set(v, (seen.get(v) || 0) + 1)
    }
    const distinct = seen.size > 50 ? 51 : seen.size
    const numeric = filled > 0 && nums / filled > 0.98
    const values = [...seen.entries()].sort((a, b) => b[1] - a[1]).map(([v]) => v)
    const binary = distinct === 2
    return {
      name,
      index: i,
      distinct,
      numeric,
      binary,
      outcomeLike: binary && values.some((v) => FAVORABLE_WORDS.test(v)),
      probability: numeric && distinct > 2 && min >= 0 && max <= 1,
      min: numeric ? min : null,
      max: numeric ? max : null,
      values: values.slice(0, 12),
      filled,
    }
  })
  const pick = (test, used = []) => cols.find((c) => test(c) && !used.includes(c.name))?.name || ''
  const person = (c) => PROTECTED_NAMES.test(c.name)
  const model = (c) => PRED_NAMES.test(c.name) || /model|predict/i.test(c.name)
  const target =
    pick((c) => TARGET_NAMES.test(c.name) && c.binary) ||
    pick((c) => c.outcomeLike && !person(c) && !model(c)) ||
    pick((c) => c.binary && !person(c) && !model(c))
  const prediction = pick((c) => c.binary && model(c), [target])
  const score =
    pick((c) => c.probability && (SCORE_NAMES.test(c.name) || model(c)) && !person(c), [target, prediction]) ||
    pick((c) => c.probability && !person(c), [target, prediction])
  const group = pick((c) => PROTECTED_NAMES.test(c.name) && c.distinct >= 2, [target, prediction, score])
  return { columns: cols, guess: { target, prediction, score, group } }
}

/** The value treated as the good outcome: a word like "yes"/"approved"/1, otherwise the rarer of two values. */
export function guessFavorable(values) {
  const hit = values.find((v) => FAVORABLE_WORDS.test(String(v).trim()))
  return hit ?? values[values.length - 1] ?? ''
}

// ------------------------------------------------------------------ analysis
const div = (x, y) => (Math.abs(y) < 1e-10 ? (Math.abs(x) < 1e-10 ? null : Infinity) : x / y)

/** EqualityML's scaled ratio: x/y folded into 0..1 (1 = equal). Both 0 -> 1; only the reference 0 -> 0. */
export function scaledRatio(x, y) {
  if (x == null || y == null || Number.isNaN(x) || Number.isNaN(y)) return null
  if (Math.abs(x) < 1e-10 && Math.abs(y) < 1e-10) return 1
  if (Math.abs(y) < 1e-10 || Math.abs(x) < 1e-10) return 0
  const r = x / y
  return r > 1 ? 1 / r : r
}

export const METRICS = [
  {
    id: 'base_rate_parity',
    name: 'Outcome balance in the data',
    needs: 'target',
    rate: 'baseRate',
    about:
      'How often each group got the good outcome in the data itself. A gap here is bias in the history the model learns from.',
  },
  {
    id: 'statistical_parity_ratio',
    name: 'Statistical parity (disparate impact)',
    needs: 'prediction',
    rate: 'selectionRate',
    about:
      'How often the model gives each group the good outcome, whatever the truth. Below 0.8 fails the four-fifths rule used in hiring and lending.',
  },
  {
    id: 'equal_opportunity_ratio',
    name: 'Equal opportunity',
    needs: 'prediction',
    rate: 'tpr',
    about: 'Of the people who truly deserved the good outcome, how many the model gave it to (true positive rate).',
  },
  {
    id: 'predictive_equality_ratio',
    name: 'Predictive equality',
    needs: 'prediction',
    rate: 'fpr',
    about: 'Of the people who did not deserve it, how many the model still gave it to (false positive rate).',
  },
  {
    id: 'predictive_parity_ratio',
    name: 'Predictive parity',
    needs: 'prediction',
    rate: 'ppv',
    about: 'When the model says “good outcome”, how often it is right for each group (precision).',
  },
  {
    id: 'accuracy_equality_ratio',
    name: 'Accuracy equality',
    needs: 'prediction',
    rate: 'acc',
    about: 'How often the model is right overall, for each group.',
  },
  {
    id: 'treatment_equality_ratio',
    name: 'Treatment equality',
    needs: 'prediction',
    rate: 'fnFp',
    about: 'The balance of missed good outcomes to wrongly given ones (false negatives ÷ false positives).',
  },
  {
    id: 'balance_positive_class',
    name: 'Balance for the positive class',
    needs: 'score',
    rate: 'gtpr',
    about: 'The average score the model gives people who truly deserved the good outcome.',
  },
  {
    id: 'balance_negative_class',
    name: 'Balance for the negative class',
    needs: 'score',
    rate: 'gfpr',
    about: 'The average score the model gives people who did not deserve it.',
  },
]

export const verdict = (v) => (v == null ? 'na' : v >= 0.8 ? 'pass' : v >= 0.6 ? 'watch' : 'fail')

/**
 * The fairness report. opts: { target, group, prediction?, score?, threshold=0.5, favorable?, predFavorable?,
 * privileged?, weights? (array, for re-weighted data), minGroup=30 }.
 */
export function analyze(table, opts) {
  const { headers, rows } = table
  const col = (name) => (name ? headers.indexOf(name) : -1)
  const ti = col(opts.target)
  const gi = col(opts.group)
  if (ti < 0) throw new Error('Choose the outcome column.')
  if (gi < 0) throw new Error('Choose the group column (for example gender or age).')
  const pi = col(opts.prediction)
  const si = col(opts.score)
  const threshold = Number.isFinite(Number(opts.threshold)) ? Number(opts.threshold) : 0.5
  const tVals = distinctValues(rows, ti)
  if (tVals.length !== 2) throw new Error(`The outcome column must have exactly two values (it has ${tVals.length}).`)
  const fav = opts.favorable ?? guessFavorable(tVals)
  const pVals = pi >= 0 ? distinctValues(rows, pi) : []
  if (pi >= 0 && pVals.length > 2)
    throw new Error('The prediction column must have two values (use the score column for numbers).')
  const pFav = opts.predFavorable ?? (pVals.includes(fav) ? fav : guessFavorable(pVals))
  const bucket = groupBucketer(rows, gi)
  const hasPred = pi >= 0 || si >= 0

  const acc = new Map()
  let used = 0
  rows.forEach((r, k) => {
    const gv = r[gi]
    const tv = r[ti]
    if (gv === '' || tv === '') return
    let yhat = null
    let s = null
    if (si >= 0) {
      if (!isNum(r[si])) return
      s = Number(r[si])
    }
    if (pi >= 0) {
      if (r[pi] === '') return
      yhat = r[pi] === pFav
    } else if (si >= 0) yhat = s >= threshold
    const w = opts.weights ? Number(opts.weights[k]) || 0 : 1
    const g = bucket(gv)
    let a = acc.get(g)
    if (!a) acc.set(g, (a = { group: g, n: 0, w: 0, pos: 0, tp: 0, fp: 0, tn: 0, fn: 0, sPos: 0, sNeg: 0 }))
    const y = tv === fav
    a.n++
    used++
    a.w += w
    if (y) a.pos += w
    if (yhat != null) {
      if (y && yhat) a.tp += w
      else if (!y && yhat) a.fp += w
      else if (!y && !yhat) a.tn += w
      else a.fn += w
    }
    if (s != null) {
      if (y) a.sPos += s * w
      else a.sNeg += s * w
    }
  })
  if (acc.size < 2) throw new Error('The group column needs at least two groups with data.')
  const minGroup = opts.minGroup ?? 30
  const groups = [...acc.values()]
    .map((a) => {
      const neg = a.w - a.pos
      return {
        group: a.group,
        n: a.n,
        small: a.n < minGroup,
        baseRate: a.pos / a.w,
        selectionRate: hasPred ? (a.tp + a.fp) / a.w : null,
        tpr: hasPred ? nullable(div(a.tp, a.tp + a.fn)) : null,
        fpr: hasPred ? nullable(div(a.fp, a.fp + a.tn)) : null,
        ppv: hasPred ? nullable(div(a.tp, a.tp + a.fp)) : null,
        acc: hasPred ? (a.tp + a.tn) / a.w : null,
        fnFp: hasPred ? (a.fp ? a.fn / a.fp : a.fn ? null : 0) : null,
        gtpr: si >= 0 && a.pos ? a.sPos / a.pos : null,
        gfpr: si >= 0 && neg ? a.sNeg / neg : null,
        counts: { tp: a.tp, fp: a.fp, tn: a.tn, fn: a.fn },
      }
    })
    .sort((a, b) => b.n - a.n)
  const lead = hasPred ? 'selectionRate' : 'baseRate'
  const privileged =
    opts.privileged && groups.some((g) => g.group === opts.privileged)
      ? opts.privileged
      : [...groups].sort((a, b) => b[lead] - a[lead] || b.n - a.n)[0].group
  const ref = groups.find((g) => g.group === privileged)
  const available = { target: true, prediction: hasPred, score: si >= 0 }
  const metrics = METRICS.filter((m) => available[m.needs]).map((m) => {
    const per = groups
      .filter((g) => g.group !== privileged)
      .map((g) => ({ group: g.group, value: scaledRatio(g[m.rate], ref[m.rate]), rate: g[m.rate], small: g.small }))
    const scored = per.filter((p) => p.value != null)
    const worst = scored.length ? scored.reduce((a, b) => (b.value < a.value ? b : a)) : null
    return {
      ...m,
      per,
      refRate: ref[m.rate],
      value: worst ? worst.value : null,
      worstGroup: worst?.group || '',
      verdict: verdict(worst?.value),
    }
  })
  const shown = metrics.filter((m) => m.value != null)
  return {
    rows: used,
    skipped: rows.length - used,
    favorable: fav,
    predFavorable: hasPred ? (pi >= 0 ? pFav : `score ≥ ${threshold}`) : '',
    privileged,
    groups,
    metrics,
    passed: shown.filter((m) => m.verdict === 'pass').length,
    total: shown.length,
    fixes: suggestFixes(metrics, table, opts),
  }
}

/**
 * A portable copy of a report: plain numbers only, no data rows. The AI Audit Register (eQual) imports this file as an
 * audit with one finding per metric. Keep `format` and `version` stable; bump the version on a breaking change.
 */
export function reportJson(r, { dataset = '', opts = {}, now = new Date() } = {}) {
  const round = (v) => (v == null || !Number.isFinite(v) ? null : Math.round(v * 10000) / 10000)
  const shown = r.metrics.filter((m) => m.value != null)
  const worst = shown.length ? shown.reduce((a, b) => (b.value < a.value ? b : a)) : null
  return {
    format: 'fairness-report',
    version: 1,
    tool: 'AI Fairness Checker',
    created_at: now.toISOString(),
    dataset: String(dataset).slice(0, 200),
    columns: {
      outcome: opts.target || '',
      group: opts.group || '',
      prediction: opts.prediction || '',
      score: opts.score || '',
    },
    rows: r.rows,
    skipped: r.skipped,
    favorable: String(r.favorable),
    model_favorable: String(r.predFavorable || ''),
    reference_group: String(r.privileged),
    summary: {
      passed: r.passed,
      total: r.total,
      verdict: r.passed === r.total ? 'pass' : worst?.verdict || 'na',
      worst_metric: worst?.id || '',
      worst_group: worst?.worstGroup || '',
      worst_value: round(worst?.value),
    },
    groups: r.groups.map((g) => ({
      group: String(g.group),
      rows: g.n,
      small: g.small,
      base_rate: round(g.baseRate),
      selection_rate: round(g.selectionRate),
      true_positive_rate: round(g.tpr),
      false_positive_rate: round(g.fpr),
      accuracy: round(g.acc),
    })),
    metrics: r.metrics.map((m) => ({
      id: m.id,
      name: m.name,
      value: round(m.value),
      verdict: m.verdict,
      worst_group: String(m.worstGroup || ''),
      per_group: m.per.map((p) => ({ group: String(p.group), value: round(p.value), small: p.small })),
    })),
  }
}

function nullable(v) {
  return v == null || !Number.isFinite(v) ? null : v
}

function distinctValues(rows, i) {
  const seen = new Set()
  for (const r of rows) {
    if (r[i] !== '') seen.add(r[i])
    if (seen.size > 2) break
  }
  return [...seen].sort()
}

/** Groups as they are, except a numeric column with many values (like age), which is split at its median. */
export function groupBucketer(rows, gi) {
  const vals = rows.map((r) => r[gi]).filter((v) => v !== '')
  const distinct = new Set(vals.slice(0, 5000))
  if (distinct.size <= 12 || !vals.every(isNum)) return (v) => v
  const sorted = vals.map(Number).sort((a, b) => a - b)
  const med = sorted[Math.floor(sorted.length / 2)]
  return (v) => (Number(v) <= med ? `≤ ${med}` : `> ${med}`)
}

/** Which fixes fit the failing checks (EqualityML maps each metric to the same family of methods). */
function suggestFixes(metrics, table, opts) {
  const failing = metrics.filter((m) => m.verdict === 'fail' || m.verdict === 'watch')
  if (!failing.length) return []
  const used = new Set([opts.target, opts.group, opts.prediction, opts.score].filter(Boolean))
  const numeric = repairable(table, used)
  const out = [
    {
      id: 'reweigh',
      name: 'Reweighing',
      about:
        'Adds a weight to every row so each group has the same share of good outcomes. Retrain your model with these weights. Nothing is deleted.',
    },
    {
      id: 'resample',
      name: 'Resampling',
      about:
        'Repeats or drops rows so each group has the same share of good outcomes, for tools that cannot use weights.',
    },
  ]
  if (numeric.length)
    out.push({
      id: 'repair',
      name: 'Disparate impact remover',
      about: `Adjusts the number columns (${numeric
        .slice(0, 4)
        .map((c) => c.name)
        .join(
          ', ',
        )}${numeric.length > 4 ? '…' : ''}) so their spread looks the same in every group, keeping each person's order within their group.`,
    })
  if (opts.score && failing.some((m) => ['equal_opportunity_ratio', 'statistical_parity_ratio'].includes(m.id)))
    out.push({
      id: 'thresholds',
      name: 'Group thresholds',
      about:
        'Picks a score cut-off for each group so the true positive rate matches the reference group, and adds a fair_prediction column. Check local law before using group-specific cut-offs.',
    })
  return out
}

// ------------------------------------------------------------------ fixes
/** Number columns a repair may change: never the chosen columns, and never person attributes such as age. */
function repairable(table, used) {
  return inspect(table).columns.filter(
    (c) => c.numeric && c.distinct > 2 && !used.has(c.name) && !PROTECTED_NAMES.test(c.name) && !c.probability,
  )
}

/** Kamiran & Calders reweighing: w(g, y) = P(g)·P(y) / P(g, y). Adds a fairness_weight column. */
export function reweigh(table, opts) {
  const { headers, rows } = table
  const ti = headers.indexOf(opts.target)
  const gi = headers.indexOf(opts.group)
  const bucket = groupBucketer(rows, gi)
  const cell = new Map()
  const nG = new Map()
  const nY = new Map()
  let n = 0
  for (const r of rows) {
    if (r[gi] === '' || r[ti] === '') continue
    const g = bucket(r[gi])
    const k = `${g}\u0000${r[ti]}`
    cell.set(k, (cell.get(k) || 0) + 1)
    nG.set(g, (nG.get(g) || 0) + 1)
    nY.set(r[ti], (nY.get(r[ti]) || 0) + 1)
    n++
  }
  const weights = rows.map((r) => {
    if (r[gi] === '' || r[ti] === '') return 0
    const g = bucket(r[gi])
    return (nG.get(g) * nY.get(r[ti])) / (n * cell.get(`${g}\u0000${r[ti]}`))
  })
  return {
    table: { headers: [...headers, 'fairness_weight'], rows: rows.map((r, i) => [...r, weights[i].toFixed(6)]) },
    weights,
  }
}

/** Seeded random numbers (mulberry32), so a fix gives the same file every time. */
export function rng(seed = 42) {
  let a = seed >>> 0
  return () => {
    a = (a + 0x6d2b79f5) >>> 0
    let t = a
    t = Math.imul(t ^ (t >>> 15), t | 1)
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61)
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

/** Uniform resampling: each group × outcome cell gets its expected size n_g·n_y/n (rows repeated or dropped). */
export function resample(table, opts, seed = 42) {
  const { headers, rows } = table
  const ti = headers.indexOf(opts.target)
  const gi = headers.indexOf(opts.group)
  const bucket = groupBucketer(rows, gi)
  const cells = new Map()
  const nG = new Map()
  const nY = new Map()
  let n = 0
  rows.forEach((r, i) => {
    if (r[gi] === '' || r[ti] === '') return
    const g = bucket(r[gi])
    const k = `${g}\u0000${r[ti]}`
    if (!cells.has(k)) cells.set(k, { g, y: r[ti], idx: [] })
    cells.get(k).idx.push(i)
    nG.set(g, (nG.get(g) || 0) + 1)
    nY.set(r[ti], (nY.get(r[ti]) || 0) + 1)
    n++
  })
  const rand = rng(seed)
  const out = []
  for (const c of cells.values()) {
    const want = Math.round((nG.get(c.g) * nY.get(c.y)) / n)
    const idx = shuffle([...c.idx], rand)
    for (let k = 0; k < want; k++) out.push(idx[k < idx.length ? k : Math.floor(rand() * idx.length)])
  }
  return { table: { headers, rows: shuffle(out, rand).map((i) => rows[i]) } }
}

function shuffle(a, rand) {
  for (let i = a.length - 1; i > 0; i--) {
    const j = Math.floor(rand() * (i + 1))
    ;[a[i], a[j]] = [a[j], a[i]]
  }
  return a
}

/**
 * Disparate impact remover (Feldman et al.): each number column is moved toward the median of the groups'
 * distributions at the same within-group rank. level 1 = full repair, 0 = unchanged.
 */
export function repair(table, opts, level = 1) {
  const { headers, rows } = table
  const gi = headers.indexOf(opts.group)
  const bucket = groupBucketer(rows, gi)
  const used = new Set([opts.target, opts.group, opts.prediction, opts.score].filter(Boolean))
  const cols = repairable(table, used)
  const out = rows.map((r) => [...r])
  for (const c of cols) {
    const byGroup = new Map()
    rows.forEach((r, i) => {
      if (r[gi] === '' || !isNum(r[c.index])) return
      const g = bucket(r[gi])
      if (!byGroup.has(g)) byGroup.set(g, [])
      byGroup.get(g).push([Number(r[c.index]), i])
    })
    const sorted = [...byGroup.values()].map((v) => v.sort((a, b) => a[0] - b[0]))
    const quantile = (arr, q) => {
      const pos = q * (arr.length - 1)
      const lo = Math.floor(pos)
      const hi = Math.ceil(pos)
      return arr[lo][0] + (arr[hi][0] - arr[lo][0]) * (pos - lo)
    }
    const decimals = Math.min(
      6,
      Math.max(...rows.slice(0, 200).map((r) => (String(r[c.index]).split('.')[1] || '').length)),
    )
    for (const arr of sorted) {
      arr.forEach(([x, i], rank) => {
        const q = arr.length > 1 ? rank / (arr.length - 1) : 0.5
        const qs = sorted.map((a) => quantile(a, q)).sort((a, b) => a - b)
        const mid = qs.length % 2 ? qs[(qs.length - 1) / 2] : (qs[qs.length / 2 - 1] + qs[qs.length / 2]) / 2
        out[i][c.index] = (x + level * (mid - x)).toFixed(decimals)
      })
    }
  }
  return { table: { headers, rows: out }, columns: cols.map((c) => c.name) }
}

/** A score cut-off per group so its true positive rate matches the reference group's; adds fair_prediction. */
export function groupThresholds(table, opts, report) {
  const { headers, rows } = table
  const ti = headers.indexOf(opts.target)
  const gi = headers.indexOf(opts.group)
  const si = headers.indexOf(opts.score)
  const bucket = groupBucketer(rows, gi)
  const fav = report.favorable
  const goal = report.groups.find((g) => g.group === report.privileged)?.tpr
  const base = Number.isFinite(Number(opts.threshold)) ? Number(opts.threshold) : 0.5
  const scores = new Map()
  rows.forEach((r) => {
    if (r[gi] === '' || !isNum(r[si]) || r[ti] !== fav) return
    const g = bucket(r[gi])
    if (!scores.has(g)) scores.set(g, [])
    scores.get(g).push(Number(r[si]))
  })
  const cut = {}
  for (const [g, s] of scores) {
    if (g === report.privileged || goal == null || !s.length) {
      cut[g] = base
      continue
    }
    s.sort((a, b) => b - a)
    const k = Math.max(1, Math.round(goal * s.length)) // the top k deserving people get the good outcome
    cut[g] = s[Math.min(k, s.length) - 1]
  }
  const yes = fav // fair_prediction uses the outcome column's own words
  const no = distinctValues(rows, ti).find((v) => v !== fav) ?? ''
  return {
    thresholds: cut,
    table: {
      headers: [...headers, 'fair_prediction'],
      rows: rows.map((r) => {
        if (r[gi] === '' || !isNum(r[si])) return [...r, '']
        const t = cut[bucket(r[gi])] ?? base
        return [...r, Number(r[si]) >= t ? yes : no]
      }),
    },
  }
}

// ------------------------------------------------------------------ sample data
/**
 * A synthetic loan dataset with bias built in, so the checker can be tried without uploading anything.
 * Every row is generated here; none of it describes real people.
 */
export function sampleLoans(n = 1200, seed = 7) {
  const rand = rng(seed)
  const normal = () => Math.sqrt(-2 * Math.log(rand() || 1e-9)) * Math.cos(2 * Math.PI * rand())
  const headers = [
    'applicant_id',
    'gender',
    'age',
    'income_k',
    'credit_score',
    'repaid',
    'model_score',
    'model_approved',
  ]
  const rows = []
  for (let i = 0; i < n; i++) {
    const female = rand() < 0.45
    const age = Math.round(22 + rand() * 40)
    const income = Math.max(12, Math.round(48 + normal() * 18 - (female ? 7 : 0)))
    const credit = Math.round(Math.min(850, Math.max(450, 660 + normal() * 70)))
    const p = 1 / (1 + Math.exp(-((credit - 640) / 45 + (income - 45) / 30)))
    const repaid = rand() < p ? 'yes' : 'no'
    // the model leans on income, which is lower for women here, and adds a small penalty: the bias to find
    const score = Math.min(0.99, Math.max(0.01, p * 0.85 + (income - 45) / 250 - (female ? 0.08 : 0) + normal() * 0.06))
    rows.push([
      `A${String(i + 1).padStart(4, '0')}`,
      female ? 'female' : 'male',
      String(age),
      String(income),
      String(credit),
      repaid,
      score.toFixed(3),
      score >= 0.5 ? 'yes' : 'no',
    ])
  }
  return { headers, rows }
}
