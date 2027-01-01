// The permission dashboard: every kind of access ALTRON can have, its state now, and where to change it.
import { useEffect, useState } from 'react'
import { api } from '../../lib/api'
import { toast } from '../../lib/toast'

/** The browser's own answer about a device: granted, denied or prompt; '' when it does not say. */
export function usePermission(name) {
  const [state, setState] = useState('')
  useEffect(() => {
    let p
    navigator.permissions?.query({ name }).then(
      (x) => {
        p = x
        setState(x.state)
        x.onchange = () => setState(x.state)
      },
      () => {},
    )
    return () => p && (p.onchange = null)
  }, [name])
  return state
}

const PC = [
  ['Applications', 'apps', 'Opens apps, switches windows, closes a program the normal way. Closing asks first.'],
  ['Files and folders', 'files', 'Opens, creates, renames, moves and copies in your own folders. Never deletes.'],
  ['Browser', 'input', 'Uses your mouse and keyboard in web pages and apps. Sending, buying or deleting asks first.'],
  ['Terminal', 'terminal', 'Commands from a fixed list, in your own projects. Changes ask first.'],
  ['System settings', 'controls', 'Volume, brightness, Wi-Fi and Bluetooth. Switching a radio off asks first.'],
]
const DEVICE = { granted: 'Allowed', denied: 'Blocked', prompt: 'Not asked yet' }

const ask = (what) =>
  navigator.mediaDevices.getUserMedia(what).then(
    (s) => s.getTracks().forEach((t) => t.stop()), // only the question; nothing is recorded
    () => toast.err('The browser did not allow it. You can change this from the lock icon in the address bar.'),
  )

export function Access({ desk, enabled, handsFree, open, go }) {
  const mic = usePermission('microphone')
  const camera = usePermission('camera')
  const [busy, setBusy] = useState('')
  const [policy, setPolicy] = useState('')
  const [accounts, setAccounts] = useState(null)
  useEffect(() => {
    void Promise.allSettled([
      api('/api/jarvis/settings').then((s) => setPolicy(s.policy)),
      Promise.all([api('/api/jarvis/mail/status'), api('/api/social/accounts')]).then(([m, s]) =>
        setAccounts({ mail: m.enabled, social: s.length }),
      ),
    ])
  }, [])
  const rules = desk?.rules?.rules || []
  const flip = async (r) => {
    setBusy(r.id)
    await desk.permit(r.id, !r.on).catch((e) => toast.err(e))
    setBusy('')
  }
  const device = (state, what) =>
    state === 'prompt' ? <button onClick={() => void ask(what)}>Ask the browser</button> : null
  const rows = [
    ...PC.map(([name, id, about]) => {
      const r = rules.find((x) => x.id === id)
      return [
        name,
        about,
        r ? (r.on ? 'Allowed' : 'Blocked') : enabled ? 'Reading…' : 'This PC is not connected',
        r && (
          <button
            role="switch"
            aria-checked={r.on}
            aria-label={name}
            disabled={busy === id}
            onClick={() => void flip(r)}
          >
            {r.on ? 'Block' : 'Allow'}
          </button>
        ),
      ]
    }),
    [
      'Microphone',
      handsFree ? 'Listens for its name while this page is open.' : 'Opens only when you press it.',
      DEVICE[mic] || 'The browser does not say',
      device(mic, { audio: true }),
    ],
    [
      'Camera',
      'Opens only when you ask it to look. The picture stays in this browser unless you ask for a closer look.',
      DEVICE[camera] || 'The browser does not say',
      device(camera, { video: true }),
    ],
    ['Screen access', 'The browser asks each time, and you choose the window.', 'Asks every time', null],
    [
      'Network',
      'Your words go to the AI model you connected.',
      policy === 'local_only' ? 'Only this PC' : policy === 'redacted' ? 'Cloud, without secrets' : 'Cloud allowed',
      <button key="n" onClick={() => open('settings')}>
        Change
      </button>,
    ],
    [
      'External services',
      'Mail and social accounts you connected. Sending and publishing wait for your yes.',
      accounts
        ? `Gmail ${accounts.mail ? 'connected' : 'not connected'}, ${accounts.social} social`
        : 'The state could not be read',
      <button key="e" onClick={() => go('integrations')}>
        Manage
      </button>,
    ],
    [
      'Administrative operations',
      'ALTRON has no administrator rights, reads no saved passwords and never changes your antivirus.',
      'Not possible',
      null,
    ],
  ]
  return (
    <section className="al-card">
      <h3>What ALTRON may use</h3>
      <ul className="al-access">
        {rows.map(([name, about, state, button]) => (
          <li key={name}>
            <b>{name}</b>
            <span>{about}</span>
            <em className={/^(?:Blocked|Not possible|This PC is)/.test(state) ? 'off' : ''}>{state}</em>
            <div>{button}</div>
          </li>
        ))}
      </ul>
    </section>
  )
}
