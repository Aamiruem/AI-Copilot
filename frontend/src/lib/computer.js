// JARVIS computer control (roadmap phase 5) — client side of /api/jarvis/computer/*.
// The backend enforces every rule (opt-in flag, this-machine-only, allow-listed apps, Downloads-only moves with
// undo); these helpers only call it and turn the results into short spoken-friendly sentences.
import { api } from './api'

const FOLDER = { downloads: 'Downloads', documents: 'Documents', desktop: 'Desktop' }

export function size(n) {
  if (!n) return '0 B'
  const u = ['B', 'KB', 'MB', 'GB']
  const i = Math.min(u.length - 1, Math.floor(Math.log(n) / Math.log(1024)))
  return `${(n / 1024 ** i).toFixed(i ? 1 : 0)} ${u[i]}`
}

export const computerStatus = () => api('/api/jarvis/computer/status')
export const launchOnPc = (app) => api('/api/jarvis/computer/launch', { method: 'POST', json: { app } })

export async function describeFolder(folder) {
  const r = await api(`/api/jarvis/computer/files?folder=${encodeURIComponent(folder)}`)
  const name = FOLDER[folder] || folder
  if (!r.total) return { text: `Your ${name} folder is empty.`, items: [] }
  return {
    text:
      `${name} has ${r.files} file${r.files === 1 ? '' : 's'} (${size(r.bytes)})` +
      (r.dirs ? ` and ${r.dirs} folder${r.dirs === 1 ? '' : 's'}` : '') +
      '. Newest first:',
    items: r.items.slice(0, 15).map((x) => ({
      name: x.dir ? `${x.name}/` : x.name,
      meta: x.dir ? 'folder' : size(x.size),
    })),
  }
}

export async function searchFiles(q) {
  const r = await api(`/api/jarvis/computer/search?q=${encodeURIComponent(q)}`)
  if (!r.results.length) return { text: `No files matching “${q}” in Downloads, Documents or Desktop.`, items: [] }
  return {
    text: `Found ${r.results.length}${r.truncated ? '+' : ''} match${r.results.length === 1 ? '' : 'es'} for “${q}”:`,
    items: r.results.slice(0, 15).map((x) => ({
      name: x.dir ? `${x.path}/` : x.path,
      meta: `${FOLDER[x.folder] || x.folder}${x.dir ? '' : ` · ${size(x.size)}`}`,
    })),
  }
}

export async function planOrganize() {
  const p = await api('/api/jarvis/computer/organize/plan', { method: 'POST' })
  if (!p.count)
    return { plan: p, text: 'Your Downloads folder is already tidy: there are no loose files I know how to sort.' }
  const groups = Object.entries(p.groups)
    .map(([k, v]) => `${v} into ${k}`)
    .join(', ')
  return {
    plan: p,
    text:
      `I can move ${p.count} file${p.count === 1 ? '' : 's'} in Downloads into sub-folders: ${groups}.` +
      (p.left_alone
        ? p.left_alone === 1
          ? " 1 file I don't recognise stays where it is."
          : ` ${p.left_alone} files I don't recognise stay where they are.`
        : '') +
      ' Nothing is deleted or overwritten, and you can undo it. Shall I go ahead? Say yes, show a thumbs up, or press Yes.',
  }
}

export async function applyOrganize(id) {
  const r = await api(`/api/jarvis/computer/organize/${id}/apply`, { method: 'POST' })
  const failed = r.failed.length
    ? ` ${r.failed.length} could not be moved (${r.failed
        .slice(0, 3)
        .map((f) => `${f.src}: ${f.error}`)
        .join('; ')}).`
    : ''
  return `Done. I moved ${r.moved} file${r.moved === 1 ? '' : 's'} into sub-folders.${failed} Say “undo” to put them back.`
}

export async function undoOrganize(id) {
  const r = await api(`/api/jarvis/computer/organize/${id}/undo`, { method: 'POST' })
  return `Undone. ${r.restored} file${r.restored === 1 ? '' : 's'} back in Downloads${
    r.failed.length ? `; ${r.failed.length} could not be restored` : ''
  }.`
}
