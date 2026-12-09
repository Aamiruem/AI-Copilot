// Money: income and expenses you entered, budgets, bills & subscriptions, savings goals. Tracking only: JARVIS
// reminds you about bills but never pays anything.
import { ArrowDownRight, ArrowUpRight, PiggyBank, Plus, Receipt, ShieldCheck, Trash2, Wallet } from 'lucide-react'
import { useState } from 'react'
import { api } from '../../lib/api'
import { toast } from '../../lib/toast'
import {
  Bar,
  DayBars,
  EXPENSE_CATEGORIES,
  Empty,
  INCOME_CATEGORIES,
  Section,
  label,
  money,
  save,
  shortDay,
  useLife,
} from './shared'

function TxnForm({ onDone }) {
  const [f, setF] = useState({ kind: 'expense', amount: '', category: 'food', note: '' })
  const cats = f.kind === 'expense' ? EXPENSE_CATEGORIES : INCOME_CATEGORIES
  return (
    <form
      className="lf-add"
      aria-label="Add a transaction"
      onSubmit={async (e) => {
        e.preventDefault()
        if (await save('txns', { ...f, amount: Number(f.amount) })) {
          setF({ ...f, amount: '', note: '' })
          onDone()
        }
      }}
    >
      <select
        aria-label="Type"
        value={f.kind}
        onChange={(e) =>
          setF({ ...f, kind: e.target.value, category: e.target.value === 'expense' ? 'food' : 'salary' })
        }
      >
        <option value="expense">Expense</option>
        <option value="income">Income</option>
      </select>
      <input
        aria-label="Amount"
        type="number"
        min="0.01"
        step="0.01"
        placeholder="Amount ₹"
        value={f.amount}
        onChange={(e) => setF({ ...f, amount: e.target.value })}
        required
      />
      <select aria-label="Category" value={f.category} onChange={(e) => setF({ ...f, category: e.target.value })}>
        {cats.map((c) => (
          <option key={c} value={c}>
            {label(c)}
          </option>
        ))}
      </select>
      <input
        aria-label="Note"
        placeholder="Note (optional)"
        value={f.note}
        maxLength={300}
        onChange={(e) => setF({ ...f, note: e.target.value })}
      />
      <button className="btn sm primary" disabled={!(Number(f.amount) > 0)}>
        <Plus size={14} aria-hidden="true" /> Add
      </button>
    </form>
  )
}

function BillForm({ onDone }) {
  const [f, setF] = useState({ name: '', kind: 'bill', amount: '', cycle: 'monthly', next_due: '', category: 'bills' })
  return (
    <form
      className="lf-add"
      aria-label="Add a bill or subscription"
      onSubmit={async (e) => {
        e.preventDefault()
        if (
          await save('bills', { ...f, amount: Number(f.amount) }, { ok: 'Saved. I will remind you before it is due.' })
        ) {
          setF({ ...f, name: '', amount: '', next_due: '' })
          onDone()
        }
      }}
    >
      <input
        aria-label="Name"
        placeholder="e.g. Electricity, Netflix"
        value={f.name}
        maxLength={120}
        onChange={(e) => setF({ ...f, name: e.target.value })}
      />
      <select
        aria-label="Kind"
        value={f.kind}
        onChange={(e) =>
          setF({ ...f, kind: e.target.value, category: e.target.value === 'subscription' ? 'subscriptions' : 'bills' })
        }
      >
        <option value="bill">Bill</option>
        <option value="subscription">Subscription</option>
      </select>
      <input
        aria-label="Amount"
        type="number"
        min="0"
        step="0.01"
        placeholder="₹"
        value={f.amount}
        onChange={(e) => setF({ ...f, amount: e.target.value })}
      />
      <select aria-label="Repeats" value={f.cycle} onChange={(e) => setF({ ...f, cycle: e.target.value })}>
        <option value="monthly">Monthly</option>
        <option value="yearly">Yearly</option>
        <option value="weekly">Weekly</option>
      </select>
      <input
        type="date"
        aria-label="Next due date"
        required
        value={f.next_due}
        onChange={(e) => setF({ ...f, next_due: e.target.value })}
      />
      <button className="btn sm" disabled={!f.name.trim() || !f.next_due}>
        <Plus size={14} aria-hidden="true" /> Add
      </button>
    </form>
  )
}

export function Money({ version, refresh }) {
  const [month, setMonth] = useState(() => new Date().toLocaleDateString('en-CA').slice(0, 7))
  const { data: s, error, reload } = useLife(`/api/life/finance?month=${month}`, version)
  const [budget, setBudget] = useState({ category: 'food', monthly_limit: '' })
  const [saving, setSaving] = useState({ name: '', target: '' })
  if (error) return <p className="lf-note warn">{error}</p>
  if (!s) return <p className="lf-empty">Loading…</p>
  const done = () => {
    void reload()
    refresh()
  }
  const maxCat = Math.max(1, ...s.by_category.map((c) => c.spent))
  return (
    <div className="lf-page">
      <div className="lf-row lf-between">
        <label className="lf-inline">
          Month <input type="month" value={month} onChange={(e) => e.target.value && setMonth(e.target.value)} />
        </label>
        <span className="lf-note ok">
          <ShieldCheck size={14} aria-hidden="true" /> {s.note}
        </span>
      </div>
      <div className="lf-money">
        <div className="lf-mcard hero">
          <span>Net this month</span>
          <b>{money(s.net)}</b>
          <em>{s.savings_rate === null ? 'Add your income to see a savings rate' : `${s.savings_rate}% saved`}</em>
        </div>
        <div className="lf-mcard">
          <span>Income</span>
          <b>{money(s.income)}</b>
          <em>
            <ArrowUpRight size={13} aria-hidden="true" /> entered by you
          </em>
        </div>
        <div className="lf-mcard">
          <span>Spent</span>
          <b>{money(s.expense)}</b>
          <em className={s.change_pct === null ? '' : s.change_pct > 0 ? 'up' : 'down'}>
            {s.change_pct === null ? (
              'No data last month'
            ) : (
              <>
                {s.change_pct > 0 ? <ArrowUpRight size={13} /> : <ArrowDownRight size={13} />} {Math.abs(s.change_pct)}%
                vs last month
              </>
            )}
          </em>
        </div>
        <div className="lf-mcard">
          <span>Subscriptions</span>
          <b>{money(s.subscriptions_monthly)}</b>
          <em>per month</em>
        </div>
      </div>
      <div className="lf-grid">
        <Section title="Spending by day" icon={Wallet} className="lf-span2">
          <DayBars
            title="Spent per day"
            rows={s.series}
            valueKey="spent"
            format={(v) => money(v)}
            height={150}
            empty="No expenses this month yet."
          />
        </Section>
        <Section title="By category" icon={Receipt}>
          {s.by_category.length === 0 ? (
            <Empty>No expenses yet.</Empty>
          ) : (
            <ul className="lf-cats" aria-label="Spending by category">
              {s.by_category.map((c) => (
                <li key={c.category}>
                  <span>{label(c.category)}</span>
                  <div className="lf-cat-bar" aria-hidden="true">
                    <span style={{ width: `${(100 * c.spent) / maxCat}%` }} />
                  </div>
                  <b>{money(c.spent)}</b>
                </li>
              ))}
            </ul>
          )}
        </Section>

        <Section title="Budgets" icon={Wallet}>
          {s.budgets.map((b) => (
            <div key={b.id} className="lf-budget">
              <span>
                {label(b.category)}
                <b className={b.state !== 'ok' ? 'lf-red' : ''}>
                  {money(b.spent)} / {money(b.limit)} ({b.pct}%)
                </b>
              </span>
              <Bar pct={b.pct} state={b.state} />
            </div>
          ))}
          {s.budgets.length === 0 && <Empty>No budgets yet.</Empty>}
          <form
            className="lf-add"
            aria-label="Set a budget"
            onSubmit={async (e) => {
              e.preventDefault()
              if (await save('budgets', { ...budget, monthly_limit: Number(budget.monthly_limit) })) {
                setBudget({ ...budget, monthly_limit: '' })
                done()
              }
            }}
          >
            <select
              aria-label="Category"
              value={budget.category}
              onChange={(e) => setBudget({ ...budget, category: e.target.value })}
            >
              {EXPENSE_CATEGORIES.map((c) => (
                <option key={c} value={c}>
                  {label(c)}
                </option>
              ))}
            </select>
            <input
              aria-label="Monthly limit"
              type="number"
              min="0"
              placeholder="Monthly ₹"
              value={budget.monthly_limit}
              onChange={(e) => setBudget({ ...budget, monthly_limit: e.target.value })}
            />
            <button className="btn sm" disabled={!(Number(budget.monthly_limit) > 0)}>
              Set
            </button>
          </form>
        </Section>

        <Section title="Bills & subscriptions" icon={Receipt}>
          {s.bills.length === 0 && <Empty>No bills yet.</Empty>}
          <ul className="lf-list">
            {s.bills.map((b) => (
              <li key={b.id}>
                <span className="lf-grow">
                  {b.name} <b>{money(b.amount)}</b>
                  <span className={`lf-sub${b.state === 'overdue' ? ' lf-red' : ''}`}>
                    {' '}
                    · {b.kind} · due {shortDay(b.next_due)}
                    {b.days_left !== null &&
                      ` (${b.days_left < 0 ? `${-b.days_left} d overdue` : b.days_left === 0 ? 'today' : `in ${b.days_left} d`})`}
                  </span>
                </span>
                <button
                  className="btn sm"
                  title="Record that you paid it yourself: adds the expense and moves the due date"
                  onClick={async () => {
                    if (!window.confirm(`Record that you paid ${b.name} (${money(b.amount)}) yourself?`)) return
                    try {
                      await api(`/api/life/bills/${b.id}/paid`, { method: 'POST' })
                      toast.ok('Recorded as paid. Next due date moved.')
                      done()
                    } catch (e) {
                      toast.err(e.message)
                    }
                  }}
                >
                  I paid it
                </button>
                <button
                  className="btn sm ghost icon"
                  aria-label={`Delete ${b.name}`}
                  onClick={() => void save('bills', null, { id: b.id, method: 'DELETE', done })}
                >
                  <Trash2 size={13} />
                </button>
              </li>
            ))}
          </ul>
          <BillForm onDone={done} />
        </Section>

        <Section title="Savings goals" icon={PiggyBank}>
          {(s.savings || []).length === 0 && <Empty>No savings goals yet.</Empty>}
          {(s.savings || []).map((g) => (
            <div key={g.id} className="lf-budget">
              <span>
                {g.name}
                <b>
                  {money(g.saved)} / {money(g.target)}
                </b>
              </span>
              <Bar pct={g.pct} state="good" />
              <div className="lf-row">
                {[500, 1000, 5000].map((a) => (
                  <button
                    key={a}
                    className="btn sm ghost"
                    onClick={async () => {
                      try {
                        await api(`/api/life/savings/${g.id}/deposit`, { method: 'POST', json: { amount: a } })
                        done()
                      } catch (e) {
                        toast.err(e.message)
                      }
                    }}
                  >
                    +{money(a)}
                  </button>
                ))}
              </div>
            </div>
          ))}
          <form
            className="lf-add"
            aria-label="Add a savings goal"
            onSubmit={async (e) => {
              e.preventDefault()
              if (await save('savings', { name: saving.name, target: Number(saving.target) })) {
                setSaving({ name: '', target: '' })
                done()
              }
            }}
          >
            <input
              aria-label="Savings goal"
              placeholder="e.g. New laptop"
              value={saving.name}
              maxLength={120}
              onChange={(e) => setSaving({ ...saving, name: e.target.value })}
            />
            <input
              aria-label="Target amount"
              type="number"
              min="1"
              placeholder="Target ₹"
              value={saving.target}
              onChange={(e) => setSaving({ ...saving, target: e.target.value })}
            />
            <button className="btn sm" disabled={!saving.name.trim() || !(Number(saving.target) > 0)}>
              <Plus size={14} aria-hidden="true" /> Add
            </button>
          </form>
        </Section>

        <Section title="Transactions" icon={Receipt} className="lf-span2">
          <TxnForm onDone={done} />
          {s.recent.length === 0 ? (
            <Empty>Nothing recorded this month. Try saying “I spent 250 on lunch”.</Empty>
          ) : (
            <ul className="lf-txns">
              {s.recent.map((t) => (
                <li key={t.id}>
                  <span className={`lf-txn-ic ${t.kind}`} aria-hidden="true">
                    {t.kind === 'income' ? <ArrowUpRight size={15} /> : <ArrowDownRight size={15} />}
                  </span>
                  <span className="lf-grow">
                    {t.note || label(t.category)}
                    <span className="lf-sub">
                      {' '}
                      · {label(t.category)} · {shortDay(t.day)}
                      {t.source !== 'manual' ? ` · ${t.source}` : ''}
                    </span>
                  </span>
                  <b className={t.kind === 'income' ? 'lf-green' : ''}>
                    {t.kind === 'income' ? '+' : '−'}
                    {money(t.amount)}
                  </b>
                  <button
                    className="btn sm ghost icon"
                    aria-label={`Delete ${t.note || t.category} ${money(t.amount)}`}
                    onClick={() => void save('txns', null, { id: t.id, method: 'DELETE', done })}
                  >
                    <Trash2 size={13} />
                  </button>
                </li>
              ))}
            </ul>
          )}
        </Section>
      </div>
    </div>
  )
}
