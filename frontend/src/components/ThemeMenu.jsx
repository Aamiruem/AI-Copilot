import { Check, LayoutDashboard, Monitor, Moon, Orbit, Sun } from 'lucide-react'
import { useEffect, useRef, useState } from 'react'
import { setClean, useClean } from '../lib/layout'
import { getTheme, onThemeChange, setThemeMode } from '../lib/theme'

const OPTIONS = [
  ['light', 'Light', Sun],
  ['dark', 'Dark', Moon],
  ['jarvis', 'JARVIS', Orbit],
  ['system', 'Auto (system)', Monitor],
]
const ICON = { light: Sun, dark: Moon, jarvis: Orbit, system: Monitor }

/** Top-bar theme menu: Light / Dark / JARVIS holographic / Auto, and Clean layout. Remembered per browser. */
export function ThemeMenu() {
  const [theme, setTheme] = useState(getTheme())
  const [open, setOpen] = useState(false)
  const clean = useClean()
  const ref = useRef(null)
  useEffect(() => onThemeChange(setTheme), [])
  useEffect(() => {
    if (!open) return undefined
    const close = (e) => {
      if (e.type === 'keydown' ? e.key === 'Escape' : !ref.current?.contains(e.target)) setOpen(false)
    }
    window.addEventListener('pointerdown', close)
    window.addEventListener('keydown', close)
    return () => {
      window.removeEventListener('pointerdown', close)
      window.removeEventListener('keydown', close)
    }
  }, [open])
  const Icon = ICON[theme.mode] || Moon
  return (
    <div className="theme-menu" ref={ref}>
      <button
        className="icon-btn"
        aria-label={`Theme: ${theme.mode}. Change theme`}
        aria-haspopup="menu"
        aria-expanded={open}
        title="Theme"
        onClick={() => setOpen((o) => !o)}
      >
        <Icon size={18} />
      </button>
      {open && (
        <div className="theme-pop" role="menu" aria-label="Theme">
          {OPTIONS.map(([id, label, OptIcon]) => (
            <button
              key={id}
              role="menuitemradio"
              aria-checked={theme.mode === id}
              className={theme.mode === id ? 'on' : ''}
              onClick={() => {
                setThemeMode(id)
                setOpen(false)
              }}
            >
              <OptIcon size={15} /> {label}
              {theme.mode === id && <Check size={14} className="tick" />}
            </button>
          ))}
          <div className="theme-sep" role="separator" />
          <button
            role="menuitemcheckbox"
            aria-checked={clean}
            className={clean ? 'on' : ''}
            title="Show only pinned and recent pages, a quiet top bar and no explainer cards"
            onClick={() => setClean(!clean)}
          >
            <LayoutDashboard size={15} /> Clean layout
            {clean && <Check size={14} className="tick" />}
          </button>
        </div>
      )}
    </div>
  )
}
