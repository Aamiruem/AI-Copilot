import { ArrowDownToLine, ArrowUpToLine, FlipHorizontal2, RotateCw, WandSparkles } from 'lucide-react'
import { useEffect, useState } from 'react'
import { LOOKS, clipLen, formatTime, mainTrack, trackOf } from './timeline'

/** A slider that shows its change while it moves and saves one undo step when it is let go. */
function Slider({ label, value, min, max, step, show, onLive, onDone }) {
  const [draft, setDraft] = useState(null)
  const done = () => {
    if (draft !== null) onDone(draft)
    setDraft(null)
  }
  return (
    <label className="nx-field">
      <span>
        {label} <b>{show(draft ?? value)}</b>
      </span>
      <input
        type="range"
        aria-label={label}
        min={min}
        max={max}
        step={step}
        value={draft ?? value}
        onChange={(e) => {
          setDraft(Number(e.target.value))
          onLive(Number(e.target.value))
        }}
        onPointerUp={done}
        onKeyUp={done}
        onBlur={done}
      />
    </label>
  )
}

function Choice({ label, value, options, onChange }) {
  return (
    <div className="nx-field">
      <span>{label}</span>
      <div className="nx-seg" role="group" aria-label={label}>
        {options.map(([id, name]) => (
          <button key={id} aria-pressed={value === id} onClick={() => onChange(id)}>
            {name}
          </button>
        ))}
      </div>
    </div>
  )
}

/** A number that is saved when you leave the field, so half-typed values change nothing. */
function Seconds({ label, value, onDone }) {
  const [text, setText] = useState(value.toFixed(2))
  useEffect(() => setText(value.toFixed(2)), [value])
  const done = () => {
    const n = parseFloat(text)
    if (Number.isFinite(n) && Math.abs(n - value) > 0.004) onDone(n)
    else setText(value.toFixed(2))
  }
  return (
    <label className="nx-field">
      <span>{label}</span>
      <input
        inputMode="decimal"
        value={text}
        onChange={(e) => setText(e.target.value)}
        onBlur={done}
        onKeyDown={(e) => e.key === 'Enter' && e.currentTarget.blur()}
      />
    </label>
  )
}

export function Inspector({ timeline, clip, asset, onPatch, onLive, onTrim, onLayer, onEverywhere }) {
  const [text, setText] = useState('')
  useEffect(() => setText(clip?.text || ''), [clip?.id, clip?.text])
  if (!clip)
    return (
      <aside className="nx-inspector" aria-label="Clip settings">
        <div className="nx-inspector-empty">
          <WandSparkles size={22} />
          <b>Select a clip to change it</b>
          <p>Speed, volume, fades, colour look, text, rotation and more appear here.</p>
        </div>
      </aside>
    )
  const sound = asset?.kind === 'audio'
  const picture = asset?.kind === 'image'
  const over = !sound && trackOf(timeline, clip.id) !== mainTrack(timeline)
  const percent = (v) => `${Math.round(v * 100)}%`
  const secs = (v) => (v ? `${v.toFixed(1)} s` : 'Off')
  const slider = (label, key, value, min, max, step, show) => (
    <Slider
      key={`${clip.id}-${key}`}
      {...{ label, value, min, max, step, show }}
      onLive={(v) => onLive({ [key]: v })}
      onDone={(v) => onPatch({ [key]: v })}
    />
  )
  return (
    <aside className="nx-inspector" aria-label="Clip settings">
      <div className="nx-inspector-title">
        <b title={asset?.name}>{asset?.name || 'Missing media'}</b>
        <small>{formatTime(clipLen(clip))} on the timeline</small>
      </div>
      <div className="nx-inspector-content">
        <div className="nx-two">
          {picture ? (
            <Seconds
              label="Shown for (s)"
              value={clip.source_end - clip.source_start}
              onDone={(v) => onPatch({ source_start: 0, source_end: Math.min(3600, Math.max(0.1, v)) })}
            />
          ) : (
            <>
              <Seconds
                label="From (s)"
                value={clip.source_start}
                onDone={(v) => onTrim('start', v - clip.source_start)}
              />
              <Seconds label="To (s)" value={clip.source_end} onDone={(v) => onTrim('end', v - clip.source_end)} />
            </>
          )}
        </div>
        {!picture && (
          <Choice
            label="Speed"
            value={clip.speed || 1}
            options={[0.5, 0.75, 1, 1.25, 1.5, 2, 4].map((s) => [s, `${s}×`])}
            onChange={(speed) => onPatch({ speed })}
          />
        )}
        {!picture && slider('Volume', 'volume', clip.volume ?? 1, 0, 2, 0.05, percent)}
        {slider('Fade in', 'fade_in', clip.fade_in || 0, 0, 3, 0.1, secs)}
        {slider('Fade out', 'fade_out', clip.fade_out || 0, 0, 3, 0.1, secs)}
        {!sound && (
          <>
            <Choice label="Look" value={clip.look || 'none'} options={LOOKS} onChange={(look) => onPatch({ look })} />
            <Choice
              label="Fill the frame"
              value={clip.fit || 'blur'}
              options={[
                ['blur', 'Blurred sides'],
                ['crop', 'Crop to fill'],
                ['black', 'Black sides'],
              ]}
              onChange={(fit) => onPatch({ fit })}
            />
            <label className="nx-field">
              <span>Text on the clip</span>
              <input
                maxLength={120}
                value={text}
                placeholder="For example: Wait for it…"
                onChange={(e) => {
                  setText(e.target.value)
                  onLive({ text: e.target.value })
                }}
                onBlur={(e) => onPatch({ text: e.target.value.trim() })}
                onKeyDown={(e) => e.key === 'Enter' && e.currentTarget.blur()}
              />
            </label>
            {(clip.text || text) && (
              <Choice
                label="Text position"
                value={clip.text_pos || 'bottom'}
                options={[
                  ['top', 'Top'],
                  ['middle', 'Middle'],
                  ['bottom', 'Bottom'],
                ]}
                onChange={(text_pos) => onPatch({ text_pos })}
              />
            )}
            {over && (
              <Choice
                label="Size over the story"
                value={clip.box || 'full'}
                options={[
                  ['full', 'Whole picture'],
                  ['corner', 'Corner'],
                ]}
                onChange={(box) => onPatch({ box })}
              />
            )}
            <div className="nx-clip-actions">
              <button className="nx-button" onClick={() => onPatch({ rotate: ((clip.rotate || 0) + 90) % 360 })}>
                <RotateCw size={14} /> Rotate
              </button>
              <button className="nx-button" aria-pressed={!!clip.flip} onClick={() => onPatch({ flip: !clip.flip })}>
                <FlipHorizontal2 size={14} /> Mirror
              </button>
              <button className="nx-button" onClick={onLayer}>
                {over ? <ArrowDownToLine size={14} /> : <ArrowUpToLine size={14} />}
                {over ? 'Move into the story' : 'Lay over the story'}
              </button>
              <button
                className="nx-button"
                onClick={() => onEverywhere({ look: clip.look || 'none', fit: clip.fit || 'blur' })}
              >
                Use look and fill on all clips
              </button>
            </div>
          </>
        )}
      </div>
    </aside>
  )
}
