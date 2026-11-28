// Privacy-aware Google Analytics 4.
//
// - Nothing loads unless VITE_GA_MEASUREMENT_ID is set at build time.
// - The gtag script is fetched only AFTER the visitor accepts (stricter than Consent Mode's "basic"
//   setup); declining, or a browser Global Privacy Control signal, means no Google request at all.
// - Consent Mode v2 defaults are all "denied"; ad storage, ad personalisation and Google Signals stay off.
// - Only page views (the section name) are sent. Chat content, file names and emails never are.
import { useSyncExternalStore } from 'react'

const KEY = 'aamir.analytics-consent' // "granted" | "denied"
const ID = (import.meta.env.VITE_GA_MEASUREMENT_ID || '').trim()
const isDesktop = typeof window !== 'undefined' && 'copilotDesktop' in window
export const analyticsConfigured = /^G-[A-Z0-9]{4,}$/.test(ID) && !isDesktop
const gpc = typeof navigator !== 'undefined' && navigator.globalPrivacyControl === true

function read() {
  if (gpc) return 'denied'
  try {
    return localStorage.getItem(KEY)
  } catch {
    return null
  }
}

let consent = read()
let loaded = false
const listeners = new Set()

function gtag() {
  // gtag must push the `arguments` object itself
  // eslint-disable-next-line prefer-rest-params
  window.dataLayer.push(arguments)
}

function load() {
  if (loaded || !analyticsConfigured) return
  loaded = true
  window.dataLayer = window.dataLayer || []
  window.gtag = gtag
  gtag('consent', 'default', {
    ad_storage: 'denied',
    ad_user_data: 'denied',
    ad_personalization: 'denied',
    analytics_storage: 'granted',
  })
  gtag('js', new Date())
  gtag('config', ID, { send_page_view: false, allow_google_signals: false, allow_ad_personalization_signals: false })
  const s = document.createElement('script')
  s.async = true
  s.src = `https://www.googletagmanager.com/gtag/js?id=${encodeURIComponent(ID)}`
  document.head.appendChild(s)
}

export function initAnalytics() {
  if (consent === 'granted') load()
}

export function getConsent() {
  return consent
}

export function setConsent(value) {
  consent = value === 'granted' ? 'granted' : 'denied'
  try {
    localStorage.setItem(KEY, consent)
  } catch {
    /* storage unavailable: choice lasts for this visit */
  }
  if (consent === 'granted') load()
  else if (loaded) window.gtag?.('consent', 'update', { analytics_storage: 'denied' })
  listeners.forEach((fn) => fn())
}

export function useConsent() {
  return useSyncExternalStore(
    (fn) => {
      listeners.add(fn)
      return () => listeners.delete(fn)
    },
    () => consent,
  )
}

/** Record that a section of the app was opened (only when the visitor has consented). */
export function trackPage(section, title) {
  if (!loaded || consent !== 'granted') return
  window.gtag?.('event', 'page_view', {
    page_title: title || section,
    page_location: `${window.location.origin}${window.location.pathname}#/${section}`,
  })
}
