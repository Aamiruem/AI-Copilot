import { fireEvent, render, screen } from '@testing-library/react'
import { describe, expect, it } from 'vitest'
import { FairnessTool } from '../site/fairness/FairnessPage'
import {
  analyze,
  groupThresholds,
  inspect,
  parseCsv,
  repair,
  reportJson,
  resample,
  reweigh,
  sampleLoans,
  scaledRatio,
  toCsv,
} from '../site/fairness/fairness'

// group A: TP 4, FP 1, FN 2, TN 3 · group B: TP 2, FP 0, FN 4, TN 4 (worked out by hand below)
const rows = [
  ...[...Array(4)].map(() => ['A', 'yes', 'yes']),
  ['A', 'no', 'yes'],
  ...[...Array(2)].map(() => ['A', 'yes', 'no']),
  ...[...Array(3)].map(() => ['A', 'no', 'no']),
  ...[...Array(2)].map(() => ['B', 'yes', 'yes']),
  ...[...Array(4)].map(() => ['B', 'yes', 'no']),
  ...[...Array(4)].map(() => ['B', 'no', 'no']),
]
const TABLE = { headers: ['group', 'actual', 'decision'], rows }
const OPTS = { target: 'actual', group: 'group', prediction: 'decision', minGroup: 1 }
const metric = (r, id) => r.metrics.find((m) => m.id === id)

describe('fairness metrics', () => {
  it('match hand-computed values, with A as the reference group', () => {
    const r = analyze(TABLE, OPTS)
    expect(r.privileged).toBe('A')
    expect(r.favorable).toBe('yes')
    expect(metric(r, 'base_rate_parity').value).toBeCloseTo(1) // both 6 of 10
    expect(metric(r, 'statistical_parity_ratio').value).toBeCloseTo(0.4) // 0.2 / 0.5
    expect(metric(r, 'equal_opportunity_ratio').value).toBeCloseTo(0.5) // (2/6) / (4/6)
    expect(metric(r, 'predictive_equality_ratio').value).toBe(0) // B has no false positives, A 1/4
    expect(metric(r, 'predictive_parity_ratio').value).toBeCloseTo(0.8) // 1 vs 0.8, folded
    expect(metric(r, 'accuracy_equality_ratio').value).toBeCloseTo(0.6 / 0.7)
    expect(metric(r, 'statistical_parity_ratio').verdict).toBe('fail')
    expect(metric(r, 'predictive_parity_ratio').verdict).toBe('pass')
    expect(r.metrics.some((m) => m.id === 'balance_positive_class')).toBe(false) // needs a score column
    expect(r.fixes.map((f) => f.id)).toEqual(['reweigh', 'resample'])
  })

  it('exports a portable JSON report with numbers only', () => {
    const r = analyze(TABLE, OPTS)
    const j = reportJson(r, { dataset: 'loans.csv', opts: OPTS, now: new Date('2026-12-27T10:00:00Z') })
    expect(j).toMatchObject({ format: 'fairness-report', version: 1, dataset: 'loans.csv', rows: 20 })
    expect(j.columns).toEqual({ outcome: 'actual', group: 'group', prediction: 'decision', score: '' })
    expect(j.summary).toMatchObject({ verdict: 'fail', worst_metric: 'predictive_equality_ratio', worst_group: 'B' })
    expect(j.summary.worst_value).toBe(0)
    expect(j.metrics.find((m) => m.id === 'statistical_parity_ratio').value).toBe(0.4)
    expect(j.groups.map((g) => g.group)).toEqual(['A', 'B'])
    expect(JSON.stringify(j)).not.toContain('"rows":[') // never the data rows themselves
  })

  it('folds ratios into 0..1 and treats two zero rates as equal', () => {
    expect(scaledRatio(0.5, 0.25)).toBe(0.5)
    expect(scaledRatio(0, 0)).toBe(1)
    expect(scaledRatio(0, 0.3)).toBe(0)
    expect(scaledRatio(null, 0.3)).toBeNull()
  })

  it('reads CSV with quotes and semicolons, and writes it back', () => {
    const t = parseCsv('\ufeffname;note\n"Lee, A";"said ""hi"""\r\nKim;ok\n')
    expect(t.headers).toEqual(['name', 'note'])
    expect(t.rows).toEqual([
      ['Lee, A', 'said "hi"'],
      ['Kim', 'ok'],
    ])
    expect(parseCsv(toCsv(t)).rows).toEqual(t.rows)
    expect(() => parseCsv('only,a,header\n')).toThrow(/header row/)
  })
})

describe('fixes and the sample', () => {
  const sample = sampleLoans()
  const guess = inspect(sample).guess
  const opts = { ...guess, threshold: 0.5 }

  it('guesses the outcome, group, decision and score columns of the sample', () => {
    expect(guess).toEqual({ target: 'repaid', prediction: 'model_approved', score: 'model_score', group: 'gender' })
    const r = analyze(sample, opts)
    expect(r.privileged).toBe('male')
    expect(metric(r, 'statistical_parity_ratio').verdict).not.toBe('pass') // the built-in bias is found
  })

  it('reweighing equalises the outcome balance exactly; resampling nearly', () => {
    const { weights } = reweigh(sample, opts)
    expect(metric(analyze(sample, { ...opts, weights }), 'base_rate_parity').value).toBeCloseTo(1, 6)
    const rs = resample(sample, opts)
    expect(metric(analyze(rs.table, opts), 'base_rate_parity').value).toBeGreaterThan(0.98)
    expect(resample(sample, opts).table.rows).toEqual(rs.table.rows) // seeded: same file every time
  })

  it('repairs number columns but never person attributes, and group thresholds lift equal opportunity', () => {
    expect(repair(sample, opts).columns).toEqual(['income_k', 'credit_score'])
    const before = analyze(sample, opts)
    const th = groupThresholds(sample, opts, before)
    const after = analyze(th.table, { ...opts, prediction: 'fair_prediction', score: undefined })
    expect(metric(after, 'equal_opportunity_ratio').value).toBeGreaterThan(
      metric(before, 'equal_opportunity_ratio').value,
    )
    expect(metric(after, 'equal_opportunity_ratio').value).toBeGreaterThan(0.95)
  })
})

describe('fairness checker page', () => {
  it('runs on the sample, shows the checks and compares a fix', () => {
    render(<FairnessTool />)
    fireEvent.click(screen.getByRole('button', { name: /Try a sample loan dataset/ }))
    expect(screen.getAllByText(/1,200 rows/).length).toBeGreaterThan(0)
    expect(screen.getByText(/checks fair/)).toBeTruthy()
    expect(screen.getAllByText('Statistical parity (disparate impact)').length).toBeGreaterThan(0)
    expect(screen.getByRole('button', { name: /Download report \(JSON\)/ })).toBeTruthy()
    fireEvent.click(screen.getAllByRole('button', { name: /Apply and compare/ })[0])
    expect(screen.getByRole('button', { name: /Download the fixed CSV/ })).toBeTruthy()
    expect(screen.getByText(/fairness_weight column/)).toBeTruthy()
  })
})
