import { Download, Loader2, Presentation, X } from 'lucide-react'
import { useState } from 'react'
import { downloadPresentation } from '../../lib/jarvisCommands'
import { toast } from '../../lib/toast'

/** "Create a presentation": a topic -> a themed .pptx (written by the model, or from Wikipedia without one). */
export function PresentationMaker({ onClose }) {
  const [topic, setTopic] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  async function make(e) {
    e.preventDefault()
    setBusy(true)
    setError('')
    try {
      const { name, seconds } = await downloadPresentation(topic.trim())
      toast.ok(`${name} is ready (${seconds} s) — open it in PowerPoint, Keynote or Google Slides.`)
      onClose()
    } catch (err) {
      setError(err.message)
    } finally {
      setBusy(false)
    }
  }
  return (
    <div className="study-modal" role="dialog" aria-modal="true" aria-label="Create a presentation">
      <form className="study-card stack" onSubmit={make}>
        <div className="study-head">
          <b>
            <Presentation size={16} /> Create a presentation
          </b>
          <button type="button" className="icon-btn" aria-label="Close" onClick={onClose}>
            <X size={17} />
          </button>
        </div>
        <label className="field">
          Topic
          <input
            required
            autoFocus
            maxLength={200}
            value={topic}
            onChange={(e) => setTopic(e.target.value)}
            placeholder="Solar energy for homes, our Q3 results, the water cycle…"
          />
        </label>
        <p className="muted small" style={{ margin: 0 }}>
          A 16:9 PowerPoint file downloads. With an AI model the slides are written for your topic; without one they are
          built from the Wikipedia article.
        </p>
        {error && <div className="alert">{error}</div>}
        <div>
          <button className="btn primary" disabled={busy || !topic.trim()}>
            {busy ? <Loader2 size={15} className="spin" /> : <Download size={15} />} Make the presentation
          </button>
        </div>
      </form>
    </div>
  )
}
