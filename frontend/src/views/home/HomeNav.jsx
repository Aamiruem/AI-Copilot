// The home page's JARVIS bar. It sits under the app's top bar (which already has search, theme, notifications
// and the account menu) and holds the JARVIS brand with live status, a scroll-spy tab strip for the sections
// on this page, and three tools: quick actions, home preferences and keyboard shortcuts.
import { Keyboard, Orbit, SlidersHorizontal, Zap } from 'lucide-react'
import { useEffect, useRef, useState } from 'react'
import { useDismiss } from './kit'

export function HomeNav({ online, model, sections, active, onJump, actions, onSettings, onShortcuts }) {
  const [quick, setQuick] = useState(false)
  const quickRef = useRef(null)
  const tabsRef = useRef(null)
  const barRef = useRef(null)
  useDismiss(quick, () => setQuick(false), quickRef)

  // stick just under the app's top bar, whatever height it has at this screen size
  useEffect(() => {
    const top = document.querySelector('.topbar')
    const bar = barRef.current
    if (!top || !bar) return undefined
    const fit = () => {
      const h = getComputedStyle(top).position === 'sticky' ? top.offsetHeight : 0
      bar.closest('.jh')?.style.setProperty('--jh-top', `${h}px`)
    }
    fit()
    if (!('ResizeObserver' in window)) return undefined
    const ro = new ResizeObserver(fit)
    ro.observe(top)
    return () => ro.disconnect()
  }, [])

  // keep the active tab visible inside the scrollable strip
  useEffect(() => {
    const strip = tabsRef.current
    const tab = strip?.querySelector(`[data-id="${active}"]`)
    if (!strip || !tab) return
    const left = tab.offsetLeft // the strip is position: relative, so this is relative to it
    if (left < strip.scrollLeft || left + tab.offsetWidth > strip.scrollLeft + strip.clientWidth) {
      strip.scrollTo({ left: left - 24, behavior: 'smooth' })
    }
  }, [active])

  return (
    <header className="jh-nav" ref={barRef}>
      <div className="jh-nav-row">
        <button className="jh-brand" onClick={() => onJump('jh-top')} aria-label="JARVIS AI: back to the top">
          <span className="jh-brand-mark" aria-hidden="true">
            <Orbit size={18} />
          </span>
          <span className="jh-brand-text">
            <b>JARVIS AI</b>
            <small className={online ? (model ? 'ok' : 'warn') : 'bad'}>
              <i aria-hidden="true" />
              {online ? (model ? 'Online' : 'Online · demo mode') : 'Offline'}
            </small>
          </span>
        </button>
        <nav className="jh-tabs" aria-label="Sections on this page" ref={tabsRef}>
          {sections.map(([id, label, short]) => (
            <a
              key={id}
              href={`#${id}`}
              data-id={id}
              className={active === id ? 'on' : ''}
              aria-current={active === id ? 'location' : undefined}
              title={label}
              onClick={(e) => {
                e.preventDefault()
                onJump(id)
              }}
            >
              {short || label}
            </a>
          ))}
        </nav>
        <div className="jh-nav-tools">
          <div className="jh-pop-wrap" ref={quickRef}>
            <button
              className={`jh-btn sm ${quick ? 'live' : ''}`}
              onClick={() => setQuick((o) => !o)}
              aria-haspopup="menu"
              aria-expanded={quick}
            >
              <Zap size={14} aria-hidden="true" />
              <span className="jh-hide-sm">Quick actions</span>
            </button>
            {quick && (
              <div className="jh-pop right" role="menu">
                {actions.map(([label, Icon, fn, key]) => (
                  <button
                    key={label}
                    role="menuitem"
                    onClick={() => {
                      setQuick(false)
                      fn()
                    }}
                  >
                    <Icon size={15} aria-hidden="true" />
                    <span>{label}</span>
                    {key && <kbd>{key}</kbd>}
                  </button>
                ))}
              </div>
            )}
          </div>
          <button
            className="jh-icon-btn"
            onClick={onSettings}
            aria-label="Customize the home page"
            data-tip="Customize"
          >
            <SlidersHorizontal size={16} />
          </button>
          <button
            className="jh-icon-btn jh-hide-sm"
            onClick={onShortcuts}
            aria-label="Keyboard shortcuts"
            data-tip="Shortcuts · ?"
          >
            <Keyboard size={16} />
          </button>
        </div>
      </div>
    </header>
  )
}
