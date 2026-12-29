import { AudioLines, Captions, LoaderCircle, Mic, Plus, Scissors, Sparkles, Trash2, Wand2, Zap } from 'lucide-react'
import { useState } from 'react'
import { formatTime } from './timeline'

function Card({ icon: Icon, title, text, children }) {
  return (
    <div className="nx-auto">
      <b>
        <Icon size={15} /> {title}
      </b>
      <p>{text}</p>
      {children}
    </div>
  )
}

/** Automatic tools. Each one is a single step you can undo. */
export function AutoPanel({ options, busy, hasStory, timeline, onRun, onSetting }) {
  const [pause, setPause] = useState(0.5)
  const [seconds, setSeconds] = useState(30)
  const [voice, setVoice] = useState({ text: '', language: 'en', voice: 'female' })
  const button = ({ id, icon: Icon = Zap, children, disabled, onClick, primary }) => (
    <button className={`nx-button${primary ? ' nx-primary' : ''}`} disabled={!!busy || disabled} onClick={onClick}>
      {busy === id ? <LoaderCircle className="nx-spin" size={15} /> : <Icon size={15} />} {children}
    </button>
  )
  return (
    <div className="nx-autos">
      <Card
        icon={Wand2}
        title="Edit it for me"
        text={
          options?.captions
            ? 'Cuts the pauses, writes captions, keeps music under the voice and fades the ending.'
            : 'Cuts the pauses, keeps music under the voice and fades the ending.'
        }
      >
        {button({
          id: 'edit',
          icon: Sparkles,
          primary: true,
          disabled: !hasStory,
          onClick: () => onRun('edit', { pause }),
          children: 'Auto edit',
        })}
      </Card>
      <Card icon={Scissors} title="Remove silence" text="Cuts every pause in the story, so it moves faster.">
        <div className="nx-row">
          <select aria-label="Pauses to cut" value={pause} onChange={(e) => setPause(Number(e.target.value))}>
            <option value={0.3}>Short pauses too</option>
            <option value={0.5}>Normal</option>
            <option value={1}>Long pauses only</option>
          </select>
          {button({
            id: 'silence',
            icon: Scissors,
            disabled: !hasStory,
            onClick: () => onRun('silence', { pause }),
            children: 'Cut pauses',
          })}
        </div>
      </Card>
      <Card icon={Zap} title="Make a short" text="Keeps the loudest, liveliest moments, in their original order.">
        <div className="nx-row">
          <select aria-label="Length of the short" value={seconds} onChange={(e) => setSeconds(Number(e.target.value))}>
            {[15, 30, 45, 60, 90].map((s) => (
              <option key={s} value={s}>
                {s} seconds
              </option>
            ))}
          </select>
          {button({
            id: 'highlight',
            disabled: !hasStory,
            onClick: () => onRun('highlight', { seconds }),
            children: 'Make a short',
          })}
        </div>
      </Card>
      <Card
        icon={Mic}
        title="AI voice"
        text="Type what to say. The voice starts at the playhead and brings its captions."
      >
        <textarea
          aria-label="Words for the AI voice"
          rows={3}
          maxLength={5000}
          value={voice.text}
          onChange={(e) => setVoice({ ...voice, text: e.target.value })}
        />
        <div className="nx-row">
          <select
            aria-label="Language"
            value={voice.language}
            onChange={(e) => setVoice({ ...voice, language: e.target.value })}
          >
            <option value="en">English</option>
            <option value="hi">Hindi</option>
            <option value="hinglish">Hinglish</option>
          </select>
          <select
            aria-label="Voice"
            value={voice.voice}
            onChange={(e) => setVoice({ ...voice, voice: e.target.value })}
          >
            <option value="female">Female</option>
            <option value="male">Male</option>
          </select>
        </div>
        {button({
          id: 'voice',
          icon: Mic,
          disabled: !voice.text.trim(),
          onClick: async () => (await onRun('voice', voice)) && setVoice({ ...voice, text: '' }),
          children: 'Add the voice',
        })}
      </Card>
      <Card icon={AudioLines} title="Finishing touches" text="Used in the finished video.">
        <label className="nx-check">
          <input
            type="checkbox"
            checked={timeline.duck !== false}
            onChange={(e) => onSetting({ duck: e.target.checked })}
          />
          Lower the music while someone speaks
        </label>
        <label className="nx-check">
          <input type="checkbox" checked={!!timeline.logo} onChange={(e) => onSetting({ logo: e.target.checked })} />
          Show my brand logo (added when exporting)
        </label>
      </Card>
    </div>
  )
}

export function CaptionPanel({ options, busy, hasStory, timeline, clock, onRun, onCaptions }) {
  const captions = timeline.captions || []
  const edit = (i, patch) => onCaptions(captions.map((c, n) => (n === i ? { ...c, ...patch } : c)))
  const add = () => {
    const start = clock.t
    onCaptions(
      [...captions, { start, end: start + 2, text: 'New caption', clip: '' }].sort((a, b) => a.start - b.start),
    )
  }
  return (
    <div className="nx-autos">
      <div className="nx-row">
        <button
          className="nx-button nx-primary"
          disabled={!!busy || !hasStory || !options?.captions}
          onClick={() => onRun('captions', {})}
        >
          {busy === 'captions' ? <LoaderCircle className="nx-spin" size={15} /> : <Captions size={15} />} Auto captions
        </button>
        <button className="nx-button" onClick={add}>
          <Plus size={15} /> Add at playhead
        </button>
      </div>
      {options && !options.captions && (
        <p className="nx-muted">
          Auto captions need a speech-to-text service (STT_API_URL and STT_API_KEY in the server settings). Captions you
          type, and those of the AI voice, work without it.
        </p>
      )}
      {captions.map((c, i) => (
        <div className="nx-cap" key={`${c.start}-${i}`}>
          <button onClick={() => clock.set({ t: c.start })} title="Go to this caption">
            {formatTime(c.start).slice(0, 8)}
          </button>
          <input
            aria-label={`Caption ${i + 1}`}
            defaultValue={c.text}
            key={c.text}
            maxLength={200}
            onBlur={(e) => e.target.value !== c.text && edit(i, { text: e.target.value })}
            onKeyDown={(e) => e.key === 'Enter' && e.currentTarget.blur()}
          />
          <select
            aria-label={`Length of caption ${i + 1}`}
            value=""
            onChange={(e) => edit(i, { end: c.start + Number(e.target.value) })}
          >
            <option value="">{(c.end - c.start).toFixed(1)} s</option>
            {[1, 2, 3, 4, 6].map((s) => (
              <option key={s} value={s}>
                {s} s
              </option>
            ))}
          </select>
          <button aria-label={`Delete caption ${i + 1}`} onClick={() => onCaptions(captions.filter((_, n) => n !== i))}>
            <Trash2 size={13} />
          </button>
        </div>
      ))}
      {!captions.length && <p className="nx-muted">No captions yet.</p>}
      {captions.length > 0 && (
        <button className="nx-button nx-danger" onClick={() => onCaptions([])}>
          <Trash2 size={14} /> Remove all captions
        </button>
      )}
    </div>
  )
}
