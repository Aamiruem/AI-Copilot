// Opening a page downloads its code. On a weak connection, or right after an update, that download can fail, and an
// error nobody catches makes React remove the whole app: a blank screen. `loadPage` tries again first, and PageGuard
// shows what happened with a Reload button while the menu and the rest of the app keep working.
import { RefreshCw } from 'lucide-react'
import { Component } from 'react'

/** Run a dynamic import, trying again after a short wait. */
export async function loadPage(load, waits = [400, 1500]) {
  for (const ms of waits) {
    try {
      return await load()
    } catch {
      await new Promise((r) => setTimeout(r, ms))
    }
  }
  return load()
}

const DOWNLOAD = /dynamically imported module|importing a module script|Unable to preload|Loading chunk/i

/** Give it a `key` that changes with the page, so opening another page starts clean. */
export class PageGuard extends Component {
  state = { error: null }
  static getDerivedStateFromError(error) {
    return { error }
  }
  render() {
    const { error } = this.state
    if (!error) return this.props.children
    const download = DOWNLOAD.test(error.message || '')
    return (
      <div className="card page-guard" role="alert">
        <h2>{download ? 'This page did not download' : 'This page stopped working'}</h2>
        <p>
          {download
            ? 'The connection dropped, or Autopilot was just updated. Reloading usually fixes it.'
            : 'Something went wrong while showing it. Your saved work is safe. Reload to open it again.'}
        </p>
        <button type="button" className="btn primary" onClick={() => window.location.reload()}>
          <RefreshCw size={16} /> Reload
        </button>
      </div>
    )
  }
}
