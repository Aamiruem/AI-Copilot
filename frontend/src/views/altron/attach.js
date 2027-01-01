// Files handed to ALTRON: text is read in the browser, PDF, Word, Excel and PowerPoint by the server (nothing is kept
// there), and a picture is made smaller before the vision model looks at it. Also the conversions of the Files page.
import { api } from '../../lib/api'
import { TEXT_DOC } from './logic'

export const PICTURE = /\.(?:jpe?g|png|webp|gif|bmp)$/i
const OFFICE = /\.(?:pdf|docx|xlsx|pptx)$/i
export const ACCEPT =
  '.pdf,.docx,.xlsx,.pptx,.txt,.md,.csv,.tsv,.json,.log,.xml,.html,.yaml,.yml,.ini,.py,.js,.jsx,.ts,.tsx,.java,.sql,.css,.jpg,.jpeg,.png,.webp,.gif,.bmp'

async function draw(file, most) {
  const pic = await createImageBitmap(file).catch(() => {
    throw new Error('This picture could not be opened.')
  })
  const k = Math.min(1, most / Math.max(pic.width, pic.height))
  const c = document.createElement('canvas')
  c.width = Math.round(pic.width * k)
  c.height = Math.round(pic.height * k)
  const g = c.getContext('2d')
  return { c, g, pic }
}

const serverText = async (file) => {
  const form = new FormData()
  form.append('file', file)
  return (await api('/api/altron/read-file', { method: 'POST', form })).text
}

/** { name, text } or { name, image }. Throws with words for the person. */
export async function readFile(file) {
  if (file.size > 10 * 1024 * 1024) throw new Error('That file is larger than 10 MB.')
  if (PICTURE.test(file.name)) {
    const { c, g, pic } = await draw(file, 1280)
    g.fillStyle = '#fff'
    g.fillRect(0, 0, c.width, c.height)
    g.drawImage(pic, 0, 0, c.width, c.height)
    return { name: file.name, text: '', image: c.toDataURL('image/jpeg', 0.85) }
  }
  if (OFFICE.test(file.name)) return { name: file.name, text: await serverText(file) }
  if (!TEXT_DOC.test(file.name)) throw new Error('I can read PDF, Word, Excel, PowerPoint, text and picture files.')
  return { name: file.name, text: await file.text() }
}

/** Rows of a CSV text; quotes, commas and line breaks inside quotes are kept. */
export function csvRows(text) {
  const rows = [[]]
  let cell = ''
  let quoted = false
  const s = text.replace(/^\uFEFF/, '').replace(/\r\n?/g, '\n')
  for (let i = 0; i < s.length; i++) {
    const ch = s[i]
    if (quoted) {
      if (ch !== '"') cell += ch
      else if (s[i + 1] === '"') cell += s[++i]
      else quoted = false
    } else if (ch === '"' && !cell) quoted = true
    else if (ch === ',' || ch === '\n') {
      rows.at(-1).push(cell)
      cell = ''
      if (ch === '\n') rows.push([])
    } else cell += ch
  }
  rows.at(-1).push(cell)
  return rows.filter((r) => r.some((c) => c !== ''))
}
export function csvToJson(text) {
  const [head, ...rows] = csvRows(text)
  if (!head || !rows.length) throw new Error('This table has no rows.')
  return JSON.stringify(
    rows.map((r) => Object.fromEntries(head.map((h, i) => [h.trim() || `column ${i + 1}`, r[i] ?? '']))),
    null,
    2,
  )
}
export function jsonToCsv(text) {
  let list
  try {
    list = JSON.parse(text)
  } catch {
    throw new Error('This file is not valid JSON.')
  }
  if (!Array.isArray(list) || !list.length || list.some((x) => !x || typeof x !== 'object' || Array.isArray(x)))
    throw new Error('I can turn a JSON list of records into a table. This file has another shape.')
  const head = [...new Set(list.flatMap((x) => Object.keys(x)))]
  const cell = (v) => {
    const t = v === null || v === undefined ? '' : typeof v === 'object' ? JSON.stringify(v) : String(v)
    return /[",\n]/.test(t) ? `"${t.replace(/"/g, '""')}"` : t
  }
  return [head.map(cell), ...list.map((x) => head.map((h) => cell(x[h])))].map((r) => r.join(',')).join('\n')
}

/** The kinds a file can become. */
export function targets(name) {
  if (PICTURE.test(name))
    return ['jpg', 'png', 'webp'].filter((t) => !new RegExp(`\\.${t === 'jpg' ? 'jpe?g' : t}$`, 'i').test(name))
  if (/\.csv$/i.test(name)) return ['json']
  if (/\.json$/i.test(name)) return ['csv']
  if (OFFICE.test(name)) return ['txt']
  return []
}

/** A new file of kind `to` as a Blob; the original is not touched. */
export async function convert(file, to) {
  if (file.size > 30 * 1024 * 1024) throw new Error('That file is larger than 30 MB.')
  if (PICTURE.test(file.name)) {
    const { c, g, pic } = await draw(file, 8000)
    if (to === 'jpg') {
      g.fillStyle = '#fff' // JPG has no transparency
      g.fillRect(0, 0, c.width, c.height)
    }
    g.drawImage(pic, 0, 0, c.width, c.height)
    const blob = await new Promise((r) => c.toBlob(r, `image/${to === 'jpg' ? 'jpeg' : to}`, 0.92))
    if (!blob) throw new Error('The browser could not write this picture.')
    return blob
  }
  const text =
    to === 'txt' ? await serverText(file) : to === 'json' ? csvToJson(await file.text()) : jsonToCsv(await file.text())
  return new Blob([to === 'csv' ? `\uFEFF${text}` : text], { type: 'text/plain;charset=utf-8' })
}
