// Careful listening, shared by the SkyDive and JIWA pages. The most sensible reading of a phrase is used, half a
// sentence waits for its other half, and an unclear request that would do something is asked back ("Did you say …?")
// instead of done.
import { useEffect, useRef, useState } from 'react'
import { useVoiceCommand } from '../../lib/useVoiceCommand'
import { doSoon, pageCommand, understand, unfinished, yesNo } from './skydiveBrain'

/** `overheard(text)`: true when speech may only be talk in the room; it is then asked on screen and needs a click.
 * `quick`: do complete, harmless commands (doSoon) as soon as they are said; 'page': only the page's own commands.
 * `env` is what pageCommand() knows on this page, `wake` the assistant's name, `onCommand(text)` does the request. */
export function useCarefulVoice({ wake, listen, lang, env, jv, speaker, aloud, overheard, onCommand, quick }) {
  const [check, setCheck] = useState(null) // an unclear spoken request, waiting for yes or no
  const [ignored, setIgnored] = useState('')
  const half = useRef({ text: '', timer: 0 })
  const last = useRef({ q: '', at: 0 })
  const latest = useRef(onCommand)
  latest.current = onCommand

  const act = (q) => {
    setCheck(null)
    const now = Date.now()
    // phones sometimes report the same phrase twice ("louder, louder" is meant twice)
    if (!pageCommand(q, env) && q === last.current.q && now - last.current.at < 2000) return
    last.current = { q, at: now }
    latest.current?.(q)
  }
  const maybeMine = (u) => {
    if (u.known || !overheard?.(u.text)) return act(u.text)
    return setCheck({ text: u.text, others: [], quiet: true }) // no voice question: the talk would answer it
  }
  const hear = (c, conf, readings) => {
    clearTimeout(half.current.timer)
    const start = half.current.text
    half.current.text = ''
    if (!start && check && !check.quiet) {
      const answer = yesNo(c)
      if (answer === true) return act(check.text)
      if (answer === false) return setCheck(null)
    }
    // an open microphone also hears coughs and stray words: one word must be a real command
    if (!start && listen === 'always' && !/\s/.test(c.trim()) && !pageCommand(c, env)) return undefined
    const all = (readings?.length ? readings : [c]).map((r) => (start ? `${start} ${r}` : r))
    if (listen !== 'push' && unfinished(all[0])) {
      half.current.text = all[0]
      half.current.timer = setTimeout(() => {
        half.current.text = ''
        maybeMine(understand(all.slice(0, 1), 1, env))
      }, 3500)
      return undefined
    }
    const u = understand(all, conf, env)
    if (u.sure || overheard?.(u.text)) return maybeMine(u)
    setCheck(u)
    if (aloud) void speaker.say(`Did you say: ${u.text}?`)
    return undefined
  }
  useEffect(() => () => clearTimeout(half.current.timer), [])

  const voice = useVoiceCommand({
    onCommand: (c, _source, conf, readings) => (c ? hear(c, conf, readings) : aloud && void speaker.say('Yes?')), // the wake word alone
    wakeWord: listen === 'wake' ? wake : '',
    lang,
    // after the wake word and an answer, keep talking for 10 s without the wake word
    followUpMs: listen === 'wake' ? 10000 : 0,
    handsFree: listen !== 'push',
    paused: jv.speaking, // never obey its own voice coming back through the microphone
    onBargeIn: speaker.hush,
    onIgnored: (heard) => {
      if (pageCommand(heard)?.do === 'hush') latest.current?.(heard)
      else setIgnored(heard)
    },
    name: wake,
    early: quick
      ? (t) => !check && !half.current.text && (quick !== 'page' || Boolean(pageCommand(t, env))) && doSoon(t, env)
      : undefined,
    isUser: jv.isUser,
    isEcho: jv.isEcho,
  })
  const forget = () => {
    setIgnored('')
    setCheck(null)
  }
  return { voice, check, act, dismiss: () => setCheck(null), ignored, forget }
}

/** The question on screen; `cls` holds the page's own class names. */
export function DidYouSay({ check, act, dismiss, cls }) {
  if (!check) return null
  return (
    <section className={cls.box} role="alertdialog" aria-label="Did I hear that right?">
      <p>
        {check.quiet ? 'I heard' : 'Did you say'} <b>“{check.text}”</b>
        {check.quiet ? '. Is this a job for me?' : '?'}
      </p>
      <div className={cls.row}>
        <button type="button" className={`${cls.button} on`} onClick={() => act(check.text)}>
          Yes, do it
        </button>
        {check.others.map((o) => (
          <button key={o} type="button" className={cls.button} onClick={() => act(o)}>
            {o}
          </button>
        ))}
        <button type="button" className={cls.button} onClick={dismiss}>
          No
        </button>
      </div>
    </section>
  )
}
