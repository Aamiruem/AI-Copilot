import {
  CheckCircle2,
  ExternalLink,
  Loader2,
  Mail,
  MessageCircle,
  Send,
  Smartphone,
  Unplug,
  XCircle,
} from 'lucide-react'
import { useEffect, useState } from 'react'
import { api } from '../lib/api'
import { toast } from '../lib/toast'
import './signin-setup.css'

const link = (url, text) => ({ url, text })

/** What each provider needs: [setting, label, placeholder, secret]. The server checks every value again. */
const PROVIDERS = {
  brevo: {
    name: 'Brevo',
    note: 'Free plan. Works on every server.',
    steps: [
      [
        'Create a free Brevo account. Your own email address can be the sender.',
        link('https://app.brevo.com', 'Brevo'),
      ],
      [
        'Under Senders, add the address the codes come from and confirm it.',
        link('https://app.brevo.com/senders/list', 'Senders'),
      ],
      [
        'Create an API key and copy it. If Brevo later says the IP address is unknown, turn off IP blocking under Security.',
        link('https://app.brevo.com/settings/keys/api', 'API keys'),
      ],
    ],
    fields: [
      ['smtp_from', 'Sender address (confirmed in Brevo)', 'you@example.com'],
      ['brevo_api_key', 'API key', 'xkeysib-…', true],
    ],
  },
  gmail: {
    name: 'Gmail',
    note: 'Only when Autopilot runs on your own computer.',
    steps: [
      [
        'Turn on 2-Step Verification for the account.',
        link('https://myaccount.google.com/security', 'Google security'),
      ],
      ['Create an app password and copy it.', link('https://myaccount.google.com/apppasswords', 'App passwords')],
    ],
    fields: [
      ['smtp_from', 'Gmail address', 'you@gmail.com'],
      ['smtp_password', 'App password (16 letters)', '', true],
    ],
  },
  msg91: {
    name: 'MSG91',
    note: 'Paid. For Indian numbers. Needs an approved DLT template.',
    steps: [['Create an OTP template and get it approved.', link('https://control.msg91.com', 'MSG91')]],
    fields: [
      ['msg91_auth_key', 'Auth key', '', true],
      ['msg91_otp_template_id', 'OTP template ID', ''],
    ],
  },
  twilio: {
    name: 'Twilio',
    note: 'Paid. A trial account only texts numbers you confirmed there.',
    steps: [
      [
        'Copy the Account SID, the Auth Token and your Twilio number.',
        link('https://console.twilio.com', 'Twilio console'),
      ],
    ],
    fields: [
      ['twilio_account_sid', 'Account SID', 'AC…'],
      ['twilio_auth_token', 'Auth Token', '', true],
      ['twilio_from_number', 'Twilio number', '+14155550100'],
    ],
  },
  whatsapp: {
    name: 'WhatsApp Business',
    note: 'Needs a Meta business account.',
    steps: [
      [
        'Create a template of the type Authentication with a copy-code button and get it approved.',
        link('https://business.facebook.com/wa/manage/message-templates/', 'Templates'),
      ],
      [
        'Create a permanent access token for a System User.',
        link('https://business.facebook.com/settings/system-users', 'System users'),
      ],
    ],
    fields: [
      ['whatsapp_token', 'Access token', 'EAA…', true],
      ['whatsapp_phone_number_id', 'Phone number ID', ''],
      ['whatsapp_otp_template', 'Template name', 'login_code'],
      ['whatsapp_template_language', 'Template language', 'en_US'],
    ],
  },
  google: {
    name: 'Google',
    fields: [
      ['google_client_id', 'Client ID', '….apps.googleusercontent.com'],
      ['google_client_secret', 'Client secret', 'GOCSPX-…', true],
    ],
  },
}

const SECTIONS = [
  { id: 'email', title: 'Email codes', icon: Mail, providers: ['brevo', 'gmail'] },
  { id: 'google', title: 'Continue with Google', icon: CheckCircle2, providers: ['google'] },
  { id: 'sms', title: 'SMS codes', icon: Smartphone, providers: ['msg91', 'twilio'] },
  { id: 'whatsapp', title: 'WhatsApp codes', icon: MessageCircle, providers: ['whatsapp'] },
]

function Steps({ steps }) {
  return (
    <ol className="sis-steps">
      {steps.map(([text, target]) => (
        <li key={text}>
          {text}{' '}
          <a href={target.url} target="_blank" rel="noreferrer">
            {target.text} <ExternalLink size={12} aria-hidden="true" />
          </a>
        </li>
      ))}
    </ol>
  )
}

function Problem({ children }) {
  return children ? (
    <div className="result-line bad" role="alert">
      <XCircle size={15} /> {children}
    </div>
  ) : null
}

/** Keys → one real test code → typed back → saved. Google has no code: its keys are checked with Google. */
function SetupForm({ section, status, me, onDone, onCancel }) {
  const options = section.providers.filter((p) => p !== 'gmail' || status.gmail_possible)
  const [provider, setProvider] = useState(options[0])
  const [values, setValues] = useState({})
  const [destination, setDestination] = useState(section.id === 'email' ? me.email : me.phone || '')
  const [sent, setSent] = useState(null)
  const [code, setCode] = useState('')
  const [everyone, setEveryone] = useState(status.verification_required)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const info = PROVIDERS[provider]
  const google = provider === 'google'

  async function run(work) {
    setBusy(true)
    setError('')
    try {
      await work()
    } catch (err) {
      setError(err.message)
    } finally {
      setBusy(false)
    }
  }

  const submitKeys = (e) => {
    e.preventDefault()
    void run(async () => {
      if (google) return onDone(await api('/api/admin/sign-in/google', { method: 'PUT', json: { values } }))
      setSent(await api('/api/admin/sign-in/test', { method: 'POST', json: { provider, values, destination } }))
      setCode('')
    })
  }

  const submitCode = (e) => {
    e.preventDefault()
    void run(async () => {
      const json = section.id === 'email' ? { code, require_verification: everyone } : { code }
      onDone(await api('/api/admin/sign-in/confirm', { method: 'POST', json }))
    })
  }

  if (sent)
    return (
      <form className="sis-form" onSubmit={submitCode}>
        <p>
          A test code is on its way to <b>{sent.sent_to}</b>. Look in the spam folder too.
        </p>
        <label className="field">
          Code you received
          <input
            className="mono"
            inputMode="numeric"
            autoComplete="one-time-code"
            maxLength={6}
            autoFocus
            required
            value={code}
            onChange={(e) => setCode(e.target.value.replace(/\D/g, ''))}
          />
        </label>
        {section.id === 'email' && (
          <label className="sis-check">
            <input type="checkbox" checked={everyone} onChange={(e) => setEveryone(e.target.checked)} />
            <span>
              Everyone must confirm their email once with a code.{' '}
              <span className="muted">People whose address does not work can then no longer sign in.</span>
            </span>
          </label>
        )}
        <Problem>{error}</Problem>
        <div className="sis-actions">
          <button className="btn primary" disabled={busy || code.length !== 6}>
            {busy ? <Loader2 size={15} className="spin" /> : <CheckCircle2 size={15} />} Turn on
          </button>
          <button type="button" className="btn ghost" onClick={() => setSent(null)} disabled={busy}>
            Back
          </button>
        </div>
      </form>
    )

  return (
    <form className="sis-form" onSubmit={submitKeys}>
      {options.length > 1 && (
        <div className="sis-choice" role="radiogroup" aria-label="Service">
          {options.map((id) => (
            <button
              key={id}
              type="button"
              role="radio"
              aria-checked={id === provider}
              className={`btn sm ${id === provider ? 'primary' : 'ghost'}`}
              onClick={() => {
                setProvider(id)
                setValues({})
                setError('')
              }}
            >
              {PROVIDERS[id].name}
            </button>
          ))}
        </div>
      )}
      {info.note && <p className="muted small">{info.note}</p>}
      {google ? (
        <ol className="sis-steps">
          <li>
            Create an OAuth client of the type Web application.{' '}
            <a href="https://console.cloud.google.com/auth/clients" target="_blank" rel="noreferrer">
              Google clients <ExternalLink size={12} aria-hidden="true" />
            </a>
          </li>
          <li>
            Under Authorized redirect URIs, add exactly this address:
            <code className="sis-copy">{status.google_redirect_uri}</code>
          </li>
          <li>
            On the Audience page, publish the app. Until then only your test users can sign in.{' '}
            <a href="https://console.cloud.google.com/auth/audience" target="_blank" rel="noreferrer">
              Audience <ExternalLink size={12} aria-hidden="true" />
            </a>
          </li>
        </ol>
      ) : (
        <Steps steps={info.steps} />
      )}
      {info.fields.map(([name, label, placeholder, secret]) => (
        <label className="field" key={`${provider}-${name}`}>
          {label}
          <input
            type={secret ? 'password' : 'text'}
            required
            value={values[name] || ''}
            onChange={(e) => setValues({ ...values, [name]: e.target.value })}
            placeholder={placeholder}
            autoComplete="off"
            autoCapitalize="none"
            spellCheck="false"
          />
        </label>
      ))}
      {!google && (
        <label className="field">
          {section.id === 'email' ? 'Send a test code to' : 'Send a test code to (with country code)'}
          <input
            type={section.id === 'email' ? 'email' : 'tel'}
            required
            value={destination}
            onChange={(e) => setDestination(e.target.value)}
            placeholder={section.id === 'email' ? '' : '+919876543210'}
          />
        </label>
      )}
      <Problem>{error}</Problem>
      <div className="sis-actions">
        <button className="btn primary" disabled={busy}>
          {busy ? <Loader2 size={15} className="spin" /> : <Send size={15} />}
          {google ? 'Check and turn on' : 'Send test code'}
        </button>
        <button type="button" className="btn ghost" onClick={onCancel} disabled={busy}>
          Cancel
        </button>
      </div>
      <small className="muted">Keys are stored encrypted on the server and never shown again.</small>
    </form>
  )
}

/** Admin page: which sign-in options work, and connecting the ones that do not. Super Admin only. */
export function SignInSetup({ me }) {
  const [status, setStatus] = useState(null)
  const [error, setError] = useState('')
  const [open, setOpen] = useState('')

  useEffect(() => {
    api('/api/admin/sign-in')
      .then(setStatus)
      .catch((e) => setError(e.message))
  }, [])

  async function remove(section) {
    if (!window.confirm(`Remove the saved keys for ${section.title}? People can then no longer sign in this way.`))
      return
    try {
      setStatus(await api(`/api/admin/sign-in/${section.id}`, { method: 'DELETE' }))
      toast.ok(`${section.title}: keys removed`)
    } catch (e) {
      toast.err(e)
    }
  }

  return (
    <section className="panel sis" id="sign-in-options" aria-labelledby="sis-title">
      <h3 id="sis-title">Sign-in options</h3>
      <p className="muted small">Password sign-in always works. Turn on the others here, one at a time.</p>
      <Problem>{error}</Problem>
      {!status && !error && <div className="skeleton" style={{ height: 160 }} />}
      {status &&
        SECTIONS.map((section) => {
          const s = status.sections[section.id]
          const Icon = section.icon
          return (
            <div className="sis-row" key={section.id}>
              <div className="sis-head">
                <Icon size={18} aria-hidden="true" />
                <div>
                  <b>{section.title}</b>
                  <div className="muted small">
                    {s.needs_reconnect
                      ? 'The saved keys can no longer be read. Connect again.'
                      : s.source === 'app'
                        ? [s.provider, s.sender, s.key_hint && `key ending in ${s.key_hint}`]
                            .filter(Boolean)
                            .join(' · ')
                        : s.ready
                          ? 'Set on the server'
                          : 'Not set up'}
                  </div>
                </div>
                <span className={`state ${s.ready ? 'on' : ''}`}>{s.ready ? 'On' : 'Off'}</span>
                {open !== section.id && (
                  <button className={`btn sm ${s.ready ? 'ghost' : 'primary'}`} onClick={() => setOpen(section.id)}>
                    {s.ready ? 'Change' : 'Set up'}
                    <span className="sr-only"> {section.title}</span>
                  </button>
                )}
                {s.source === 'app' && open !== section.id && (
                  <button className="btn ghost sm" onClick={() => void remove(section)}>
                    <Unplug size={14} /> Remove
                  </button>
                )}
              </div>
              {open === section.id && (
                <SetupForm
                  section={section}
                  status={status}
                  me={me}
                  onCancel={() => setOpen('')}
                  onDone={(next) => {
                    setStatus(next)
                    setOpen('')
                    toast.ok(`${section.title} is on`)
                  }}
                />
              )}
            </div>
          )
        })}
    </section>
  )
}
