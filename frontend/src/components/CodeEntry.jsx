import { CheckCircle2, Loader2, RotateCw } from 'lucide-react'
import { useEffect, useRef, useState } from 'react'
import { resendCode } from '../lib/api'

function useCountdown(seconds, key) {
  const [left, setLeft] = useState(seconds)
  useEffect(() => {
    setLeft(seconds)
    if (!seconds) return undefined
    const t = setInterval(() => setLeft((s) => Math.max(0, s - 1)), 1000)
    return () => clearInterval(t)
  }, [seconds, key])
  return left
}

const clock = (s) => `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`

/**
 * One-time-code entry: numeric input with SMS/email autofill, resend with cooldown, expiry and attempts.
 * `onVerify(code)` must throw on failure (its message is shown). `children` render extra fields (e.g. new password).
 */
export function CodeEntry({ challenge, onChallenge, onVerify, submitLabel = 'Verify', canSubmit = true, children }) {
  const [code, setCode] = useState('')
  const [busy, setBusy] = useState(false)
  const [resending, setResending] = useState(false)
  const [error, setError] = useState('')
  const [info, setInfo] = useState('')
  const inputRef = useRef(null)
  const length = challenge.code_length || 6
  const resendIn = useCountdown(challenge.resend_in, challenge.challenge_id + challenge.expires_in)
  const expiresIn = useCountdown(challenge.expires_in, challenge.challenge_id + challenge.resend_in)

  useEffect(() => {
    setCode('')
    setError('')
    inputRef.current?.focus()
  }, [challenge.challenge_id])

  async function submit(value = code) {
    if (value.length !== length || busy || !canSubmit) return
    setBusy(true)
    setError('')
    try {
      await onVerify(value)
    } catch (e) {
      setError(e.message)
      setCode('')
      inputRef.current?.focus()
    } finally {
      setBusy(false)
    }
  }

  async function resend() {
    setResending(true)
    setError('')
    try {
      const next = await resendCode(challenge.challenge_id)
      onChallenge(next)
      setInfo('A new code is on its way. The previous code no longer works.')
    } catch (e) {
      setError(e.message)
    } finally {
      setResending(false)
    }
  }

  return (
    <form
      className="stack"
      onSubmit={(e) => {
        e.preventDefault()
        void submit()
      }}
    >
      <p className="muted small" style={{ margin: 0 }}>
        {challenge.message}
      </p>
      <label className="field">
        Verification code
        <input
          ref={inputRef}
          className="mono"
          style={{ fontSize: 22, letterSpacing: '0.4em', textAlign: 'center' }}
          inputMode="numeric"
          autoComplete="one-time-code"
          pattern={`\\d{${length}}`}
          maxLength={length}
          required
          value={code}
          aria-describedby="code-help"
          onChange={(e) => {
            const v = e.target.value.replace(/\D/g, '').slice(0, length)
            setCode(v)
            if (v.length === length && canSubmit) void submit(v)
          }}
        />
        <small id="code-help" className="muted">
          {expiresIn > 0 ? `Expires in ${clock(expiresIn)}` : 'This code has expired — request a new one.'}
        </small>
      </label>
      {children}
      {error && (
        <div className="alert" role="alert">
          {error}
        </div>
      )}
      {info && !error && <div className="result-line ok">{info}</div>}
      <button className="btn primary lg" disabled={busy || code.length !== length || !canSubmit}>
        {busy ? <Loader2 size={16} className="spin" /> : <CheckCircle2 size={16} />} {submitLabel}
      </button>
      <button
        type="button"
        className="btn ghost"
        onClick={() => void resend()}
        disabled={resending || resendIn > 0}
        aria-live="polite"
      >
        {resending ? <Loader2 size={15} className="spin" /> : <RotateCw size={15} />}{' '}
        {resendIn > 0 ? `Resend code in ${resendIn}s` : 'Resend code'}
      </button>
    </form>
  )
}
