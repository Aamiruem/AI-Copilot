// Theme: dark / light / system mode and a customizable accent color, saved per browser.
const MODE_KEY = 'copilot.theme'
const ACCENT_KEY = 'copilot.accent'

export const ACCENTS = [
  { id: 'blue', label: 'Blue', color: '#2563eb' },
  { id: 'violet', label: 'Violet', color: '#7c3aed' },
  { id: 'cyan', label: 'Cyan', color: '#0891b2' },
  { id: 'emerald', label: 'Emerald', color: '#059669' },
  { id: 'amber', label: 'Amber', color: '#d97706' },
  { id: 'rose', label: 'Rose', color: '#e11d48' },
]
const SECONDARY = '#7c3aed'
const SECONDARY_ALT = '#2563eb' // used when the accent itself is violet

const listeners = new Set()

function read(key, fallback) {
  try {
    return localStorage.getItem(key) || fallback
  } catch {
    return fallback
  }
}

function write(key, value) {
  try {
    localStorage.setItem(key, value)
  } catch {
    /* storage unavailable: the choice lasts until reload */
  }
}

function rgb(hex) {
  const n = parseInt(hex.slice(1), 16)
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255]
}

function mix(hex, target, amount) {
  const [r, g, b] = rgb(hex)
  const [tr, tg, tb] = rgb(target)
  const c = (a, t) => Math.round(a + (t - a) * amount)
  return `#${[c(r, tr), c(g, tg), c(b, tb)].map((v) => v.toString(16).padStart(2, '0')).join('')}`
}

const systemDark = () => typeof window !== 'undefined' && window.matchMedia?.('(prefers-color-scheme: dark)').matches

export function getTheme() {
  const mode = read(MODE_KEY, 'dark')
  const accent = read(ACCENT_KEY, ACCENTS[0].color)
  return { mode, accent, resolved: mode === 'system' ? (systemDark() ? 'dark' : 'light') : mode }
}

export function applyTheme() {
  const { resolved, accent } = getTheme()
  const root = document.documentElement
  const secondary = accent.toLowerCase() === SECONDARY ? SECONDARY_ALT : SECONDARY
  root.dataset.theme = resolved
  root.style.setProperty('--accent', accent)
  root.style.setProperty('--accent-rgb', rgb(accent).join(' '))
  root.style.setProperty('--accent-2', secondary)
  root.style.setProperty('--accent-2-rgb', rgb(secondary).join(' '))
  // readable accent for text and icons on the current background
  root.style.setProperty(
    '--accent-text',
    resolved === 'dark' ? mix(accent, '#ffffff', 0.35) : mix(accent, '#000000', 0.12),
  )
  document
    .querySelector('meta[name="theme-color"]')
    ?.setAttribute('content', resolved === 'dark' ? '#0b1020' : '#f8fafc')
  listeners.forEach((fn) => fn(getTheme()))
}

export function setThemeMode(mode) {
  write(MODE_KEY, mode)
  applyTheme()
}

export function setAccent(color) {
  write(ACCENT_KEY, color)
  applyTheme()
}

export function onThemeChange(fn) {
  listeners.add(fn)
  return () => listeners.delete(fn)
}

export function initTheme() {
  applyTheme()
  window.matchMedia?.('(prefers-color-scheme: dark)').addEventListener?.('change', () => {
    if (getTheme().mode === 'system') applyTheme()
  })
}
