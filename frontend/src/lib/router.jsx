// Minimal client-side router on the History API (no dependency). Public pages and /app/<section> get real URLs.
import { useSyncExternalStore } from 'react'

const listeners = new Set()
const emit = () => listeners.forEach((fn) => fn())
if (typeof window !== 'undefined') {
  window.addEventListener('popstate', emit)
  // number every history entry this tab makes, so Back knows whether there is a page of ours to go back to
  if (typeof window.history.state?.idx !== 'number') window.history.replaceState({ idx: 0 }, '')
}
const depth = () => (typeof window.history.state?.idx === 'number' ? window.history.state.idx : 0)

export function currentPath() {
  const p = window.location.pathname.replace(/\/index\.html$/, '/') || '/'
  return p.length > 1 ? p.replace(/\/+$/, '') : p
}

export function navigate(to, { replace = false } = {}) {
  const [path, hash = ''] = to.split('#')
  if (path === currentPath() && !hash) return
  window.history[replace ? 'replaceState' : 'pushState']({ idx: replace ? depth() : depth() + 1 }, '', to)
  emit()
  if (!hash) window.scrollTo({ top: 0 })
}

/** True when this tab opened another page of the site before the current one. */
export function canGoBack() {
  return depth() > 0
}

/** The browser's Back when there is a page of ours behind this one, otherwise go to `fallback` (e.g. the parent). */
export function goBack(fallback = '/') {
  if (canGoBack()) window.history.back()
  else navigate(fallback)
}

export function usePath() {
  return useSyncExternalStore((fn) => {
    listeners.add(fn)
    return () => listeners.delete(fn)
  }, currentPath)
}

/** <a> that navigates without a page reload (keeps normal behaviour for new tabs / modified clicks). */
export function Link({ to, children, className, onClick, ...rest }) {
  return (
    <a
      href={to}
      className={className}
      onClick={(e) => {
        onClick?.(e)
        if (e.defaultPrevented || e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return
        e.preventDefault()
        navigate(to)
      }}
      {...rest}
    >
      {children}
    </a>
  )
}
