// JARVIS computer control (roadmap phase 5) — client side of /api/jarvis/computer/*.
// The backend enforces every rule (opt-in flag, this-machine-only, allow-listed apps, Downloads-only moves with
// undo); these helpers only call it and turn the results into short spoken-friendly sentences.
// On the online site the server cannot reach this PC, so computerStatus() switches to the Autopilot PC bridge on this
// computer (127.0.0.1:8765, /bridge/desk/computer/*), which checks the sign-in with the online server first.
import { api } from './api'
import { bridge } from './desktopAgents'

let viaBridge = false
const pc = (path, opts) => (viaBridge ? bridge(`/computer${path}`, opts) : api(`/api/jarvis/computer${path}`, opts))

const FOLDER = { downloads: 'Downloads', documents: 'Documents', desktop: 'Desktop', pictures: 'Pictures' }

export function size(n) {
  if (!n) return '0 B'
  const u = ['B', 'KB', 'MB', 'GB']
  const i = Math.min(u.length - 1, Math.floor(Math.log(n) / Math.log(1024)))
  return `${(n / 1024 ** i).toFixed(i ? 1 : 0)} ${u[i]}`
}

/** Computer-control status. When the server is not on this PC, the PC bridge is used if it is running here. */
export async function computerStatus() {
  const s = await api('/api/jarvis/computer/status')
  if (s.enabled || s.local) {
    viaBridge = false
    return s
  }
  try {
    const b = await bridge('/computer/status', { timeout: 4000 })
    viaBridge = Boolean(b?.enabled)
    return b?.enabled ? b : { ...s, bridgeReason: b?.reason || '' }
  } catch (e) {
    viaBridge = false
    return { ...s, bridgeReason: e.status ? e.message : '' }
  }
}
export const pcViaBridge = () => viaBridge
/** Any computer-control route, the way this page reaches the PC (after computerStatus() found it). */
export const onPc = (path, opts) => pc(path, opts)
export const launchOnPc = (app) => pc('/launch', { method: 'POST', json: { app } })
export const diagnosePc = () => pc('/diagnose', { timeout: 30000 })
/** Close a program the normal way (like its X button, so it can still ask to save). Approval happens in the UI. */
export const closeProgram = (name) => pc('/close', { method: 'POST', json: { name }, timeout: 20000 })

export async function describeFolder(folder) {
  const r = await pc(`/files?folder=${encodeURIComponent(folder)}`)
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
  const r = await pc(`/search?q=${encodeURIComponent(q)}`)
  if (!r.results.length) return { text: `No files matching “${q}” in Downloads, Documents or Desktop.`, items: [] }
  return {
    text: `Found ${r.results.length}${r.truncated ? '+' : ''} match${r.results.length === 1 ? '' : 'es'} for “${q}”:`,
    items: r.results.slice(0, 15).map((x) => ({
      name: x.dir ? `${x.path}/` : x.path,
      meta: `${FOLDER[x.folder] || x.folder}${x.dir ? '' : ` · ${size(x.size)}`}`,
    })),
  }
}

const partial = (r) => (r.truncated ? ' The folder is very large, so I checked only part of it.' : '')

export async function largestFiles(folder) {
  const r = await pc(`/largest?folder=${encodeURIComponent(folder)}`, { timeout: 30000 })
  const name = FOLDER[folder] || folder
  if (!r.items.length) return { text: `There are no files in ${name}.`, items: [] }
  return {
    text: `The largest files in ${name} (${r.scanned} files, ${size(r.bytes)} in all):${partial(r)}`,
    items: r.items.map((x) => ({ name: x.path, meta: size(x.size) })),
  }
}

export async function duplicateFiles(folder) {
  const r = await pc(`/duplicates?folder=${encodeURIComponent(folder)}`, { timeout: 45000 })
  const name = FOLDER[folder] || folder
  if (!r.groups) return { text: `No identical files found in ${name} (${r.scanned} checked).${partial(r)}`, items: [] }
  return {
    text:
      `${r.groups} set${r.groups === 1 ? '' : 's'} of identical files in ${name}. The extra copies use ` +
      `${size(r.wasted)}. I don't delete files, so remove the ones you don't need yourself.${partial(r)}`,
    items: r.items
      .flatMap((g, i) => g.files.map((f) => ({ name: f, meta: `set ${i + 1} · ${size(g.size)}` })))
      .slice(0, 30),
  }
}

/** Tidy-ups that can still be undone; none when this page can't reach the PC. */
export async function undoable() {
  const s = await computerStatus()
  if (!s?.enabled) return []
  return (await pc('/history')).items
}

/** Save text as a new file in Documents/JARVIS and show it in an editor. It is not run. */
export const saveOnPc = (name, text) => pc('/save', { method: 'POST', json: { name, text } })

export async function planOrganize(folder = 'downloads') {
  const p = await pc(`/organize/plan${folder === 'desktop' ? '?folder=desktop' : ''}`, { method: 'POST' })
  const where = FOLDER[folder] || folder
  if (!p.count)
    return { plan: p, text: `Your ${where} folder is already tidy: there are no loose files I know how to sort.` }
  const groups = Object.entries(p.groups)
    .map(([k, v]) => `${v} into ${k}`)
    .join(', ')
  return {
    plan: p,
    text:
      `I can move ${p.count} file${p.count === 1 ? '' : 's'} in ${where} into sub-folders: ${groups}.` +
      (p.left_alone
        ? p.left_alone === 1
          ? " 1 file I don't recognise stays where it is."
          : ` ${p.left_alone} files I don't recognise stay where they are.`
        : '') +
      ' Nothing is deleted or overwritten, and you can undo it. Shall I go ahead? Say yes, show a thumbs up, or press Yes.',
  }
}

export async function applyOrganize(id) {
  const r = await pc(`/organize/${id}/apply`, { method: 'POST' })
  const failed = r.failed.length
    ? ` ${r.failed.length} could not be moved (${r.failed
        .slice(0, 3)
        .map((f) => `${f.src}: ${f.error}`)
        .join('; ')}).`
    : ''
  return `Done. I moved ${r.moved} file${r.moved === 1 ? '' : 's'} into sub-folders.${failed} Say “undo” to put them back.`
}

export async function undoOrganize(id) {
  const r = await pc(`/organize/${id}/undo`, { method: 'POST' })
  return `Undone. ${r.restored} file${r.restored === 1 ? '' : 's'} back where they were${
    r.failed.length ? `; ${r.failed.length} could not be restored` : ''
  }.`
}
