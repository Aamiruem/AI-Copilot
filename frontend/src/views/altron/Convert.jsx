import { FileOutput, Loader2 } from 'lucide-react'
import { useRef, useState } from 'react'
import { ACCEPT, convert, targets } from './attach'

/** Turn a picture, a table or a document into another kind of file. */
export function Convert({ openKnowledge, attach }) {
  const pick = useRef(null)
  const [file, setFile] = useState(null)
  const [busy, setBusy] = useState('')
  const [said, setSaid] = useState(null) // { ok, text }
  const kinds = file ? targets(file.name) : []
  const run = async (to) => {
    setBusy(to)
    setSaid(null)
    try {
      const url = URL.createObjectURL(await convert(file, to))
      const name = `${file.name.replace(/\.[^.]+$/, '')}.${to}`
      Object.assign(document.createElement('a'), { href: url, download: name }).click()
      setTimeout(() => URL.revokeObjectURL(url), 5000)
      setSaid({ ok: true, text: `${name} is in your Downloads folder. The original is unchanged.` })
    } catch (e) {
      setSaid({ ok: false, text: e.message })
    } finally {
      setBusy('')
    }
  }
  return (
    <section className="al-card">
      <h3>Convert, read or search documents</h3>
      <p className="al-sub">
        Pictures between JPG, PNG and WebP. Tables between CSV and JSON. PDF, Word, Excel and PowerPoint to plain text.
      </p>
      <div className="al-row">
        <button onClick={() => pick.current.click()}>
          <FileOutput size={16} /> {file ? 'Another file' : 'Choose a file to convert'}
        </button>
        <button onClick={attach}>Ask about a document or picture</button>
        <button onClick={openKnowledge}>Search inside my documents</button>
        <input
          ref={pick}
          type="file"
          hidden
          accept={ACCEPT}
          aria-label="File to convert"
          onChange={(e) => {
            setFile(e.target.files?.[0] || null)
            setSaid(null)
            e.target.value = ''
          }}
        />
      </div>
      {file && (
        <div className="al-row">
          <b>{file.name}</b>
          {kinds.map((k) => (
            <button key={k} className="al-primary" disabled={Boolean(busy)} onClick={() => void run(k)}>
              {busy === k ? <Loader2 size={16} className="al-spin" /> : null} Save as {k.toUpperCase()}
            </button>
          ))}
          {!kinds.length && <span>I cannot convert this kind of file.</span>}
        </div>
      )}
      {said && <p className={said.ok ? '' : 'al-error'}>{said.text}</p>}
    </section>
  )
}
