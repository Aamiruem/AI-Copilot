// Top-bar Share and Download (install as an app) buttons.
// Share uses the system share sheet when the device has one, otherwise copies the link.
// Download installs the web app (PWA, see public/manifest.webmanifest) on phones and computers.
import { Check, Copy, Download, MonitorSmartphone, Share2, X } from 'lucide-react'
import { useEffect, useRef, useState } from 'react'
import { BRAND } from '../lib/brand'
import { toast } from '../lib/toast'

// The browser offers installation once, early; keep the event for when the user clicks Download.
let deferredPrompt = null
const subscribers = new Set()
if (typeof window !== 'undefined') {
  window.addEventListener('beforeinstallprompt', (e) => {
    e.preventDefault()
    deferredPrompt = e
    subscribers.forEach((fn) => fn())
  })
  window.addEventListener('appinstalled', () => {
    deferredPrompt = null
    subscribers.forEach((fn) => fn())
  })
}

const isStandalone = () =>
  typeof window !== 'undefined' &&
  (window.matchMedia?.('(display-mode: standalone)').matches || window.navigator.standalone === true)
const isIos = () => typeof navigator !== 'undefined' && /iphone|ipad|ipod/i.test(navigator.userAgent)

export const shareUrl = () => `${window.location.origin}/`

export async function shareApp() {
  const url = shareUrl()
  const data = { title: BRAND.name, text: `${BRAND.name} — your AI problem-solving team with JARVIS.`, url }
  if (navigator.share && (!navigator.canShare || navigator.canShare(data))) {
    try {
      await navigator.share(data)
      return 'shared'
    } catch (e) {
      if (e?.name === 'AbortError') return 'cancelled'
      // fall through to copying the link
    }
  }
  try {
    await navigator.clipboard.writeText(url)
    toast.ok('Link copied — paste it anywhere to share.')
    return 'copied'
  } catch {
    toast.err(`Copy this link to share: ${url}`)
    return 'failed'
  }
}

export function ShareInstall() {
  const [open, setOpen] = useState(false)
  const [, refresh] = useState(0)
  const [copied, setCopied] = useState(false)
  const wrap = useRef(null)

  useEffect(() => {
    const fn = () => refresh((n) => n + 1)
    subscribers.add(fn)
    return () => subscribers.delete(fn)
  }, [])
  useEffect(() => {
    if (!open) return
    const close = (e) => !wrap.current?.contains(e.target) && setOpen(false)
    const esc = (e) => e.key === 'Escape' && setOpen(false)
    document.addEventListener('pointerdown', close)
    document.addEventListener('keydown', esc)
    return () => {
      document.removeEventListener('pointerdown', close)
      document.removeEventListener('keydown', esc)
    }
  }, [open])

  const install = async () => {
    if (!deferredPrompt) return
    const p = deferredPrompt
    deferredPrompt = null
    await p.prompt()
    const { outcome } = await p.userChoice
    if (outcome === 'accepted') {
      toast.ok(`${BRAND.name} is being installed.`)
      setOpen(false)
    }
    refresh((n) => n + 1)
  }
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(shareUrl())
      setCopied(true)
      setTimeout(() => setCopied(false), 1800)
    } catch {
      toast.err('Could not copy the link.')
    }
  }

  const installed = isStandalone()
  return (
    <>
      <button className="icon-btn" aria-label="Share" title="Share" onClick={() => void shareApp()}>
        <Share2 size={17} />
      </button>
      <div className="share-wrap" ref={wrap}>
        <button
          className={`icon-btn ${open ? 'on' : ''}`}
          aria-label="Download the app"
          title="Download the app"
          aria-expanded={open}
          aria-haspopup="dialog"
          onClick={() => setOpen((o) => !o)}
        >
          <Download size={17} />
        </button>
        {open && (
          <div className="share-panel" role="dialog" aria-label="Download the app">
            <div className="share-head">
              <b>
                <MonitorSmartphone size={15} /> Get the {BRAND.name} app
              </b>
              <button className="icon-btn" aria-label="Close" onClick={() => setOpen(false)}>
                <X size={15} />
              </button>
            </div>
            <div className="share-body">
              {installed ? (
                <p className="share-ok">
                  <Check size={15} /> You are using the installed app.
                </p>
              ) : deferredPrompt ? (
                <>
                  <p>
                    Install it on this device — it opens in its own window, like a native app, and stays up to date.
                  </p>
                  <button className="btn primary" onClick={install}>
                    <Download size={15} /> Install app
                  </button>
                </>
              ) : isIos() ? (
                <ol>
                  <li>
                    Tap the <b>Share</b> button in Safari.
                  </li>
                  <li>
                    Choose <b>Add to Home Screen</b>, then <b>Add</b>.
                  </li>
                </ol>
              ) : (
                <ol>
                  <li>
                    <b>Phone (Android):</b> open the browser menu <b>⋮</b> → <b>Install app</b> or{' '}
                    <b>Add to Home screen</b>.
                  </li>
                  <li>
                    <b>Computer (Chrome / Edge):</b> click the install icon in the address bar, or menu <b>⋮</b> →{' '}
                    <b>Cast, save and share</b> → <b>Install page as app</b>.
                  </li>
                </ol>
              )}
              <div className="share-link">
                <code>{shareUrl()}</code>
                <button className="btn ghost sm" onClick={copy}>
                  {copied ? <Check size={14} /> : <Copy size={14} />} {copied ? 'Copied' : 'Copy link'}
                </button>
              </div>
            </div>
          </div>
        )}
      </div>
    </>
  )
}
