import { Laptop, Link2, Loader2, Smartphone, Unlink } from 'lucide-react'
import { useEffect, useState } from 'react'
import { deskVia, linkThisPc, thisPcLink, unlinkThisPc } from '../../lib/desktopAgents'
import { toast } from '../../lib/toast'

export const ONLINE_SITE = 'https://ai-copilot-7jkj.vercel.app'

/**
 * "Use from any device": link this PC once (from the online site opened on this PC), then the same page works from a
 * phone or another computer through the relay. Shown in the Freefall and Jiwa setup areas.
 */
export function RemoteLink({ page = 'freefall', onChange }) {
  const route = deskVia()
  const [info, setInfo] = useState(null)
  const [busy, setBusy] = useState('')

  useEffect(() => {
    if (route !== 'bridge') return
    let alive = true
    const load = () =>
      thisPcLink()
        .then((i) => alive && setInfo(i))
        .catch(() => alive && setInfo(null))
    void load()
    const id = setInterval(load, 5000) // shows "connected" once the PC reaches the server
    return () => {
      alive = false
      clearInterval(id)
    }
  }, [route])

  async function link() {
    setBusy('link')
    try {
      const name = window.prompt('Name for this PC (shown on your other devices)', 'My PC')
      if (name === null) return
      setInfo(await linkThisPc(name.trim().slice(0, 80) || 'My PC'))
      toast.ok('This PC is linked. Open Autopilot on your phone or another computer to use it.')
      onChange?.()
    } catch (err) {
      toast.err(err)
    } finally {
      setBusy('')
    }
  }

  async function unlink() {
    if (!window.confirm('Unlink this PC? Your other devices will no longer reach it until you link it again.')) return
    setBusy('unlink')
    try {
      setInfo(await unlinkThisPc(info?.link_id))
      toast.ok('This PC is unlinked.')
      onChange?.()
    } catch (err) {
      toast.err(err)
    } finally {
      setBusy('')
    }
  }

  if (route === 'relay')
    return (
      <div className="dk-remote on">
        <Smartphone size={16} aria-hidden="true" />
        <span>
          <b>Working from this device.</b> Commands go to your linked PC through Autopilot's server, and the PC still
          asks before anything risky.
        </span>
      </div>
    )

  if (route === 'api')
    return (
      <div className="dk-remote">
        <Laptop size={16} aria-hidden="true" />
        <span>
          <b>Use it from your phone too:</b> open{' '}
          <a href={`${ONLINE_SITE}/app/${page}`} target="_blank" rel="noreferrer">
            the online site
          </a>{' '}
          on this PC once and press <b>Link this PC</b> here.
        </span>
      </div>
    )

  const state = info?.linked ? (info.connected ? 'connected' : info.error || 'connecting…') : ''
  return (
    <div className={`dk-remote ${info?.connected ? 'on' : ''}`}>
      <Smartphone size={16} aria-hidden="true" />
      {info?.linked ? (
        <span>
          <b>Linked as {info.name}</b> · <span className="dk-remote-state">{state}</span>. Use this page from any device
          signed in to your account.
        </span>
      ) : (
        <span>
          <b>Use from any device.</b> Link this PC, then run tasks from your phone or another computer while this PC is
          on.
        </span>
      )}
      {info?.linked ? (
        <button className="btn ghost sm" onClick={() => void unlink()} disabled={!!busy}>
          {busy === 'unlink' ? <Loader2 size={14} className="spin" /> : <Unlink size={14} />} Unlink
        </button>
      ) : (
        <button
          className="btn primary sm"
          onClick={() => void link()}
          disabled={!!busy || !info}
          title={info ? 'Link this PC to your account' : 'Needs the latest Autopilot on this PC'}
        >
          {busy === 'link' ? <Loader2 size={14} className="spin" /> : <Link2 size={14} />} Link this PC
        </button>
      )}
    </div>
  )
}
