import {
  ChevronDown,
  ChevronLeft,
  Copy,
  Download,
  HelpCircle,
  LogIn,
  LogOut,
  Settings,
  Share2,
  UserPlus,
  UserRound,
} from 'lucide-react'
import { useEffect, useRef, useState } from 'react'
import { logout } from '../lib/api'
import { BRAND } from '../lib/brand'
import { useI18n } from '../lib/i18n'
import { navigate } from '../lib/router'
import { toast } from '../lib/toast'
import { InstallInfo, shareApp, shareUrl } from './ShareInstall'

const isDesktopApp = () => typeof window !== 'undefined' && 'copilotDesktop' in window

/**
 * Right-most top-bar account button: who is signed in, sign in with another account, create an account,
 * download / install the app, share, copy the link, profile, settings, help and sign out.
 */
export function AccountMenu({ user, go }) {
  const { t } = useI18n()
  const [open, setOpen] = useState(false)
  const [panel, setPanel] = useState('menu') // menu | install
  const wrap = useRef(null)
  useEffect(() => {
    if (!open) return undefined
    const close = (e) => {
      if (e.type === 'keydown' ? e.key === 'Escape' : !wrap.current?.contains(e.target)) setOpen(false)
    }
    document.addEventListener('pointerdown', close)
    document.addEventListener('keydown', close)
    return () => {
      document.removeEventListener('pointerdown', close)
      document.removeEventListener('keydown', close)
    }
  }, [open])
  useEffect(() => {
    if (!open) setPanel('menu')
  }, [open])

  const name = user?.name || user?.email?.split('@')[0] || 'Account'
  const initial = (user?.name || user?.email || '?')[0].toUpperCase()
  const pick = (fn) => () => {
    setOpen(false)
    fn()
  }
  /** Sign out, then open the sign-in or sign-up page. */
  const switchTo = (path) => async () => {
    setOpen(false)
    await logout()
    navigate(path, { replace: true })
  }
  const copyLink = async () => {
    try {
      await navigator.clipboard.writeText(shareUrl())
      toast.ok('Link copied')
    } catch {
      toast.err(`Copy this link: ${shareUrl()}`)
    }
    setOpen(false)
  }

  return (
    <div className="account-menu" ref={wrap}>
      <button
        className={`account-btn ${open ? 'on' : ''}`}
        aria-haspopup="menu"
        aria-expanded={open}
        aria-label={`${t('Account')}: ${name}`}
        onClick={() => setOpen((o) => !o)}
      >
        <span className="account-avatar" aria-hidden="true">
          {initial}
        </span>
        <span className="account-id">
          <span className="account-name" title={name}>
            {name}
          </span>
          {user?.role_label && <small className="account-role">{user.role_label}</small>}
        </span>
        <ChevronDown size={14} className="account-chev" />
      </button>
      {open && (
        <div className="account-pop" role="menu" aria-label={t('Account')}>
          {panel === 'install' ? (
            <>
              <button className="account-back" role="menuitem" onClick={() => setPanel('menu')}>
                <ChevronLeft size={15} /> {t('Get the app')}
              </button>
              <InstallInfo onInstalled={() => setOpen(false)} />
            </>
          ) : (
            <>
              <div className="account-head">
                <span className="account-avatar lg" aria-hidden="true">
                  {initial}
                </span>
                <div>
                  <b>{name}</b>
                  <small>{user?.email}</small>
                  {user?.role_label && <em>{user.role_label}</em>}
                </div>
              </div>
              <div className="account-group">
                <button role="menuitem" onClick={pick(() => go('profile'))}>
                  <UserRound size={16} /> {t('Profile & security')}
                </button>
                <button role="menuitem" onClick={pick(() => go('settings'))}>
                  <Settings size={16} /> {t('Settings')}
                </button>
              </div>
              <div className="account-group">
                <button role="menuitem" onClick={() => setPanel('install')}>
                  <Download size={16} /> {isDesktopApp() ? t('Desktop app') : t('Download the app')}
                </button>
                <button role="menuitem" onClick={pick(() => void shareApp())}>
                  <Share2 size={16} /> {t('Share')} {BRAND.name}
                </button>
                <button role="menuitem" onClick={() => void copyLink()}>
                  <Copy size={16} /> {t('Copy link')}
                </button>
              </div>
              <div className="account-group">
                <button role="menuitem" onClick={switchTo('/login')}>
                  <LogIn size={16} /> {t('Sign in with another account')}
                </button>
                <button role="menuitem" onClick={switchTo('/register')}>
                  <UserPlus size={16} /> {t('Create a new account')}
                </button>
                <button role="menuitem" onClick={pick(() => go('help'))}>
                  <HelpCircle size={16} /> {t('Help')}
                </button>
              </div>
              <div className="account-group">
                <button role="menuitem" className="danger" onClick={switchTo('/login')}>
                  <LogOut size={16} /> {t('Sign out')}
                </button>
              </div>
            </>
          )}
        </div>
      )}
    </div>
  )
}
