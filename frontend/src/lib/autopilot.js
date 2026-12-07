// AI Autopilot API client (backend: app/api/autopilot.py).
import { api, download, getApiBase } from './api'

const P = (id) => `/api/autopilot/projects/${id}`
const enc = encodeURIComponent

export const autopilot = {
  overview: () => api('/api/autopilot/overview'),
  projects: (archived = false, q = '') => api(`/api/autopilot/projects?archived=${archived}&q=${enc(q)}`),
  create: (json) => api('/api/autopilot/projects', { method: 'POST', json }),
  project: (id) => api(P(id)),
  events: (id, after = '') => api(`${P(id)}/events${after ? `?after=${enc(after)}` : ''}`),
  update: (id, json) => api(P(id), { method: 'PATCH', json }),
  start: (id, json = {}) => api(`${P(id)}/start`, { method: 'POST', json }),
  stop: (id) => api(`${P(id)}/stop`, { method: 'POST' }),
  answer: (id, answers, skip = false) => api(`${P(id)}/answers`, { method: 'POST', json: { answers, skip } }),
  duplicate: (id) => api(`${P(id)}/duplicate`, { method: 'POST' }),
  archive: (id, archived) => api(`${P(id)}/archive`, { method: 'POST', json: { archived } }),
  remove: (id) => api(P(id), { method: 'DELETE' }),
  exportZip: (id, name) => download(`${P(id)}/export`, `${name || 'project'}.zip`),
  importZip: (file) => {
    const form = new FormData()
    form.append('file', file)
    return api('/api/autopilot/projects/import', { method: 'POST', form, timeout: 180000 })
  },
  extract: (file) => {
    const form = new FormData()
    form.append('file', file)
    return api('/api/autopilot/requirements/extract', { method: 'POST', form, timeout: 60000 })
  },
  files: (id) => api(`${P(id)}/files`),
  read: (id, path) => api(`${P(id)}/file?path=${enc(path)}`),
  write: (id, path, content) => api(`${P(id)}/file`, { method: 'PUT', json: { path, content } }),
  del: (id, path) => api(`${P(id)}/file?path=${enc(path)}`, { method: 'DELETE' }),
  exec: (id, command) => api(`${P(id)}/exec`, { method: 'POST', json: { command }, timeout: 960000 }),
  test: (id) => api(`${P(id)}/test`, { method: 'POST', timeout: 960000 }),
  aiEdit: (id, message) => api(`${P(id)}/ai-edit`, { method: 'POST', json: { message }, timeout: 300000 }),
  run: (id, runId) => api(`${P(id)}/runs/${runId}`),
  checkpoint: (id, label) => api(`${P(id)}/checkpoints`, { method: 'POST', json: { label } }),
  restore: (id, cid) => api(`${P(id)}/checkpoints/${cid}/restore`, { method: 'POST' }),
  dropCheckpoint: (id, cid) => api(`${P(id)}/checkpoints/${cid}`, { method: 'DELETE' }),
  previewUrl: async (id) => {
    const r = await api(`${P(id)}/preview-url`)
    return { ...r, url: `${getApiBase()}${r.path}` }
  },
  router: (days = 30) => api(`/api/autopilot/router?days=${days}`),
  saveRoutes: (routes) => api('/api/autopilot/router', { method: 'PUT', json: { routes } }),
  checkModel: () => api('/api/autopilot/router/check', { method: 'POST', timeout: 60000 }),
}

export const STATUS = {
  draft: { label: 'Draft', tone: '' },
  queued: { label: 'Starting', tone: 'blue' },
  analyzing: { label: 'Analyzing', tone: 'blue' },
  needs_input: { label: 'Needs your answers', tone: 'amber' },
  planning: { label: 'Planning', tone: 'blue' },
  designing: { label: 'Designing', tone: 'violet' },
  building: { label: 'Building', tone: 'blue' },
  testing: { label: 'Testing', tone: 'cyan' },
  fixing: { label: 'Fixing errors', tone: 'amber' },
  reviewing: { label: 'Reviewing', tone: 'violet' },
  documenting: { label: 'Documenting', tone: 'blue' },
  completed: { label: 'Completed', tone: 'green' },
  failed: { label: 'Needs attention', tone: 'red' },
  stopped: { label: 'Stopped', tone: '' },
}
export const RUNNING = [
  'queued',
  'analyzing',
  'planning',
  'designing',
  'building',
  'testing',
  'fixing',
  'reviewing',
  'documenting',
]
export const isRunning = (p) => Boolean(p && (p.running || RUNNING.includes(p.status)))

export function timeAgo(iso) {
  if (!iso) return ''
  const s = Math.max(0, (Date.now() - new Date(iso).getTime()) / 1000)
  if (s < 60) return 'just now'
  if (s < 3600) return `${Math.floor(s / 60)} min ago`
  if (s < 86400) return `${Math.floor(s / 3600)} h ago`
  return new Date(iso).toLocaleDateString()
}
