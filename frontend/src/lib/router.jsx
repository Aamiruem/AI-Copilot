// Minimal client-side router on the History API (no dependency). Public pages and /app/<section> get real URLs.
import { useSyncExternalStore } from 'react'

const listeners = new Set()
const emit = () => listeners.forEach((fn) => fn())
if (typeof window !== 'undefined') window.addEventListener('popstate', emit)

export function currentPath() {
  const p = window.location.pathname.replace(/\/index\.html$/, '/') || '/'
  return p.length > 1 ? p.replace(/\/+$/, '') : p
}

export function navigate(to, { replace = false } = {}) {
  const [path, hash = ''] = to.split('#')
  if (path === currentPath() && !hash) return
  window.history[replace ? 'replaceState' : 'pushState'](null, '', to)
  emit()
  if (!hash) window.scrollTo({ top: 0 })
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
