import { ArrowLeft, ArrowRight, Check, Loader2, RotateCcw, Shuffle, Sparkles, X, XCircle } from 'lucide-react'
import { useEffect, useState } from 'react'
import { api } from '../../lib/api'
import { generateStudy } from '../../lib/chatTools'

/** Quiz and flashcards from a topic, one of your documents, or pasted text. Works without an AI model too. */
export function StudyPanel({ kind, onClose, docs: attachedDocs = [], initialTopic = '' }) {
  const [source, setSource] = useState(attachedDocs.length ? 'doc' : 'topic')
  const [topic, setTopic] = useState(initialTopic)
  const [text, setText] = useState('')
  const [docId, setDocId] = useState(attachedDocs[0]?.id || '')
  const [docs, setDocs] = useState(attachedDocs)
  const [count, setCount] = useState(10)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [set, setSet] = useState(null)
  const label = kind === 'quiz' ? 'Quiz' : 'Flashcards'

  useEffect(() => {
    if (source !== 'doc') return
    api('/api/knowledge')
      .then((list) => {
        setDocs(list)
        if (!docId && list[0]) setDocId(list[0].id)
      })
      .catch(() => {})
  }, [source]) // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    const esc = (e) => e.key === 'Escape' && onClose()
    window.addEventListener('keydown', esc)
    return () => window.removeEventListener('keydown', esc)
  }, [onClose])

  async function make(e) {
    e.preventDefault()
    setBusy(true)
    setError('')
    try {
      const body = { kind, count: Number(count) }
      if (source === 'topic') body.topic = topic.trim()
      else if (source === 'doc') body.doc_id = docId
      else body.text = text
      setSet(await generateStudy(body))
    } catch (err) {
      setError(err.message)
    } finally {
      setBusy(false)
    }
  }

  return (
    <div className="study-modal" role="dialog" aria-modal="true" aria-label={label}>
      <div className="study-card">
        <div className="study-head">
          <b>
            <Sparkles size={16} /> {set ? set.title : label}
          </b>
          {set && (
            <small className="muted">
              {set.engine === 'builtin' ? 'from the source text (no AI model)' : `by ${set.model}`}
              {set.url ? ' · ' : ''}
              {set.url && (
                <a href={set.url} target="_blank" rel="noreferrer">
                  source
                </a>
              )}
            </small>
          )}
          <button className="icon-btn" aria-label="Close" onClick={onClose}>
            <X size={17} />
          </button>
        </div>
        {!set ? (
          <form className="stack" onSubmit={make}>
            <div className="seg" role="radiogroup" aria-label="Source">
              {[
                ['topic', 'Topic'],
                ['doc', 'My document'],
                ['text', 'Paste text'],
              ].map(([id, l]) => (
                <button
                  type="button"
                  key={id}
                  role="radio"
                  aria-checked={source === id}
                  className={source === id ? 'on' : ''}
                  onClick={() => setSource(id)}
                >
                  {l}
                </button>
              ))}
            </div>
            {source === 'topic' && (
              <label className="field">
                Topic
                <input
                  required
                  maxLength={200}
                  value={topic}
                  onChange={(e) => setTopic(e.target.value)}
                  placeholder="Photosynthesis, the French Revolution, machine learning…"
                />
              </label>
            )}
            {source === 'doc' &&
              (docs.length ? (
                <label className="field">
                  Document
                  <select value={docId} onChange={(e) => setDocId(e.target.value)}>
                    {docs.map((d) => (
                      <option key={d.id} value={d.id}>
                        {d.title}
                      </option>
                    ))}
                  </select>
                </label>
              ) : (
                <p className="muted small">No documents yet: attach one with “+ → Upload files”, or use a topic.</p>
              ))}
            {source === 'text' && (
              <label className="field">
                Your notes
                <textarea
                  required
                  rows={6}
                  maxLength={60000}
                  value={text}
                  onChange={(e) => setText(e.target.value)}
                  placeholder="Paste a chapter, your notes or an article…"
                />
              </label>
            )}
            <label className="field">
              How many {kind === 'quiz' ? 'questions' : 'cards'}
              <input type="number" min={3} max={25} value={count} onChange={(e) => setCount(e.target.value)} />
            </label>
            {error && <div className="alert">{error}</div>}
            <div>
              <button className="btn primary" disabled={busy || (source === 'doc' && !docId)}>
                {busy ? <Loader2 size={15} className="spin" /> : <Sparkles size={15} />} Make {label.toLowerCase()}
              </button>
            </div>
          </form>
        ) : kind === 'quiz' ? (
          <QuizPlayer questions={set.questions} onAgain={() => setSet(null)} />
        ) : (
          <Flashcards cards={set.cards} onAgain={() => setSet(null)} />
        )}
      </div>
    </div>
  )
}

function Flashcards({ cards: initial, onAgain }) {
  const [cards, setCards] = useState(initial)
  const [i, setI] = useState(0)
  const [flipped, setFlipped] = useState(false)
  const [known, setKnown] = useState(() => new Set())
  const card = cards[i]
  const go = (d) => {
    setFlipped(false)
    setI((x) => (x + d + cards.length) % cards.length)
  }
  useEffect(() => {
    const key = (e) => {
      if (e.target.tagName === 'INPUT' || e.target.tagName === 'TEXTAREA') return
      if (e.key === ' ' || e.key === 'Enter') {
        e.preventDefault()
        setFlipped((f) => !f)
      } else if (e.key === 'ArrowRight') go(1)
      else if (e.key === 'ArrowLeft') go(-1)
    }
    window.addEventListener('keydown', key)
    return () => window.removeEventListener('keydown', key)
  })
  const mark = (ok) => {
    setKnown((s) => {
      const n = new Set(s)
      if (ok) n.add(i)
      else n.delete(i)
      return n
    })
    go(1)
  }
  return (
    <div className="fc">
      <div className="fc-progress">
        <span>
          Card {i + 1} / {cards.length}
        </span>
        <span>
          <Check size={13} /> {known.size} known
        </span>
      </div>
      <button
        className={`fc-card ${flipped ? 'flipped' : ''}`}
        onClick={() => setFlipped((f) => !f)}
        aria-label={flipped ? 'Show question' : 'Show answer'}
      >
        <span className="fc-face front">{card.front}</span>
        <span className="fc-face back">{card.back}</span>
      </button>
      <p className="muted small center">Click the card or press Space to flip · arrow keys to move</p>
      <div className="fc-actions">
        <button className="btn ghost" onClick={() => go(-1)} aria-label="Previous card">
          <ArrowLeft size={15} />
        </button>
        <button className="btn ghost" onClick={() => mark(false)}>
          <XCircle size={15} /> Study again
        </button>
        <button className="btn primary" onClick={() => mark(true)}>
          <Check size={15} /> I know it
        </button>
        <button className="btn ghost" onClick={() => go(1)} aria-label="Next card">
          <ArrowRight size={15} />
        </button>
      </div>
      <div className="fc-actions">
        <button
          className="btn ghost sm"
          onClick={() => {
            setCards((c) => [...c].sort(() => Math.random() - 0.5))
            setI(0)
            setFlipped(false)
            setKnown(new Set())
          }}
        >
          <Shuffle size={14} /> Shuffle
        </button>
        <button className="btn ghost sm" onClick={onAgain}>
          <RotateCcw size={14} /> New set
        </button>
      </div>
    </div>
  )
}

function QuizPlayer({ questions, onAgain }) {
  const [i, setI] = useState(0)
  const [picked, setPicked] = useState(null)
  const [answers, setAnswers] = useState([])
  const done = answers.length === questions.length && picked === null && i >= questions.length
  const q = questions[Math.min(i, questions.length - 1)]
  const score = answers.filter((a, k) => a === questions[k].answer).length

  if (done) {
    return (
      <div className="quiz">
        <div className={`quiz-score ${score / questions.length >= 0.7 ? 'good' : ''}`}>
          <b>
            {score} / {questions.length}
          </b>
          <span>{Math.round((score / questions.length) * 100)}% correct</span>
        </div>
        <ol className="quiz-review">
          {questions.map((qq, k) => (
            <li key={k} className={answers[k] === qq.answer ? 'ok' : 'bad'}>
              <b>{qq.question}</b>
              <span>
                {answers[k] === qq.answer ? '✓' : '✗'} Correct answer: {qq.options[qq.answer]}
              </span>
              {qq.explain && <small className="muted">{qq.explain}</small>}
            </li>
          ))}
        </ol>
        <div className="fc-actions">
          <button
            className="btn primary"
            onClick={() => {
              setI(0)
              setPicked(null)
              setAnswers([])
            }}
          >
            <RotateCcw size={15} /> Try again
          </button>
          <button className="btn ghost" onClick={onAgain}>
            New quiz
          </button>
        </div>
      </div>
    )
  }
  return (
    <div className="quiz">
      <div className="fc-progress">
        <span>
          Question {i + 1} / {questions.length}
        </span>
        <span>Score {score}</span>
      </div>
      <h3 className="quiz-q">{q.question}</h3>
      <div className="quiz-opts">
        {q.options.map((o, k) => {
          const state = picked === null ? '' : k === q.answer ? 'right' : k === picked ? 'wrong' : 'dim'
          return (
            <button key={k} className={`quiz-opt ${state}`} disabled={picked !== null} onClick={() => setPicked(k)}>
              <span className="quiz-letter">{'ABCD'[k]}</span> {o}
            </button>
          )
        })}
      </div>
      {picked !== null && (
        <div className={`quiz-feedback ${picked === q.answer ? 'ok' : 'bad'}`}>
          <b>{picked === q.answer ? 'Correct!' : `Not quite — the answer is ${q.options[q.answer]}.`}</b>
          {q.explain && <p>{q.explain}</p>}
          <button
            className="btn primary sm"
            onClick={() => {
              setAnswers((a) => [...a, picked])
              setPicked(null)
              setI((x) => x + 1)
            }}
          >
            {i + 1 < questions.length ? 'Next question' : 'See my score'} <ArrowRight size={14} />
          </button>
        </div>
      )}
    </div>
  )
}
