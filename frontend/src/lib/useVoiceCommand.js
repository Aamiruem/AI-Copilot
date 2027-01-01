import { useCallback, useEffect, useRef, useState } from 'react'

/**
 * Voice for the Command Center (Web Speech API; Chrome / Edge / Safari).
 * - push-to-talk: one utterance, then stops
 * - hands-free: keeps listening and restarts after silence; only phrases that start with the wake word are sent
 * - barge-in: as soon as you start speaking, any reply being read aloud stops
 * - open mic: hands-free with wakeWord '' sends every phrase; pass `paused` while the assistant talks so it never
 *   hears (and obeys) its own voice, and `minWords` to ignore stray one-word noise
 * - follow-up: with `followUpMs`, once the wake word started a conversation the next phrases need no wake word
 *   until the user stays quiet that long after the assistant finished (pass `paused` while it works and talks)
 * - other readings: onCommand(text, 'voice', confidence, readings) also gets the recogniser's other guesses, best first,
 *   so the page can pick the one that makes sense or ask when it is not sure
 * - early: `early(text)` true means the words so far are a complete command: it is done once they stand still for a
 *   moment, not when the browser ends the phrase (often a second later). What is said after it is a command of its own.
 * Speech is processed by the browser; nothing is recorded by this app.
 */
// Speech engines often hear a rare name as something else; these spellings count as the same wake word.
const HEARD_AS = {
  altron: ['altron', 'ultron', 'alt ron', 'all tron', 'altran', 'aldron'],
  jarvis: ['jarvis', 'jervis'],
  freefall: ['freefall', 'free fall', 'freeform', 'free form', 'three fall', 'freefall ai'],
  jiwa: ['jiwa', 'jeeva', 'jiva', 'jeewa', 'geeva', 'jeeba'],
  skydive: ['skydive', 'sky dive', 'sky drive', 'skydiving', 'sky die'],
  ultron: ['ultron', 'altron', 'ultran', 'altran', 'alt ron', 'all tron', 'ultra on'],
}
const esc = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')

const EARLY_MS = 300 // the words must stand still this long
const EARLY_KEEP = 5000 // the browser's final version of the phrase arrives within this time
const plain = (s) =>
  s
    .toLowerCase()
    .replace(/[^\p{L}\p{M}\p{N}\s]/gu, ' ')
    .replace(/\s+/g, ' ')
    .trim()
/** What `text` still asks for after `done` was carried out: '' nothing, the next command, or all of it when it is
 * really another command ("volume 10" became "volume 100"), null when other words simply follow it. */
export function stillToDo(text, done) {
  const all = plain(text)
  const had = plain(done)
  if (all === had) return ''
  if (!all.startsWith(`${had} `)) return text
  const next = /^(?:and then|and|then|also|aur|phir)\s+(.+)$/.exec(all.slice(had.length + 1))
  return next ? next[1] : null
}

/** "jarvis, altron" -> every spelling to listen for (one or more wake words, comma-separated). */
export function wakeWords(setting = 'jarvis', exact = false) {
  const words = String(setting || 'jarvis')
    .toLowerCase()
    .split(',')
    .map((w) => w.trim().replace(/\s+/g, ' '))
    .filter((w) => w.length >= 2)
  const all = (words.length ? words : ['jarvis']).flatMap((w) => (exact ? [w] : HEARD_AS[w] || [w]))
  return [...new Set(all)].sort((a, b) => b.length - a.length)
}

/** Regex source matching any wake word as a whole word. */
export const wakeAlternation = (setting, exact = false) => wakeWords(setting, exact).map(esc).join('|')

/** The phrase to show people: "Hey Jarvis" / "Hey Jarvis or Hey Altron". */
export function wakeLabel(setting) {
  const words = String(setting || 'jarvis')
    .split(',')
    .map((w) => w.trim())
    .filter((w) => w.length >= 2)
  const cap = (w) => w.replace(/\b\w/g, (c) => c.toUpperCase())
  return (words.length ? words : ['jarvis']).map((w) => `Hey ${cap(w)}`).join(' or ')
}

/** The fourth argument of onCommand: every different reading, the first guess first; nothing when there is only one. */
const readings = (first, others) => {
  const seen = new Set()
  const all = [first, ...others]
    .map((t) => t.trim())
    .filter((t) => t && !seen.has(t.toLowerCase()) && seen.add(t.toLowerCase()))
  return all.length > 1 ? [all] : []
}

export function useVoiceCommand({
  onCommand,
  lang = 'en-IN',
  wakeWord = 'jarvis',
  handsFree = false,
  rate = 1,
  onBargeIn,
  paused = false,
  minWords = 1,
  followUpMs = 0,
  exactWake = false, // wake-word sensitivity: true = only the exact name, false = also its common mishearings
  name = '', // the assistant's name: saying it interrupts, also with an open microphone (no wake word)
  onIgnored, // (text) a clear phrase was heard but not acted on because it did not start with the wake word
  isUser, // (text) => true when the user is clearly talking over the assistant: interrupt and listen
  early, // (text) => true when an unfinished phrase is already a complete command
  isEcho, // (text) => true when the microphone heard the assistant's own voice: never an interruption or a command
}) {
  const Recognition = typeof window !== 'undefined' && (window.SpeechRecognition || window.webkitSpeechRecognition)
  const sttSupported = Boolean(Recognition)
  const ttsSupported = typeof window !== 'undefined' && 'speechSynthesis' in window
  const [listening, setListening] = useState(false)
  const [pushing, setPushing] = useState(false) // a push-to-talk phrase is being recorded (not hands-free)
  const [speaking, setSpeaking] = useState(false)
  const [interim, setInterim] = useState('')
  const [error, setError] = useState('')
  const [blocked, setBlocked] = useState(false) // no permission or no microphone: voice cannot work until that changes
  const recRef = useRef(null)
  const wantRef = useRef(false) // hands-free: keep listening until turned off
  const resumeRef = useRef(false) // push-to-talk used while hands-free is on: return to hands-free afterwards
  const cbRef = useRef(onCommand)
  cbRef.current = onCommand
  const bargeRef = useRef(onBargeIn) // e.g. stop JARVIS's neural voice when the user starts talking
  bargeRef.current = onBargeIn
  const opts = useRef({})
  opts.current = { wakeWord, handsFree, minWords, followUpMs, exactWake, isEcho, isUser, name, onIgnored, early }
  const soon = useRef({ timer: 0, done: '', at: 0 }) // the command done before its phrase was final
  const barged = useRef(false) // the user interrupted: what they are saying now is a command, not an echo
  const convoUntil = useRef(0) // follow-up window: phrases before this time need no wake word
  const engaged = useRef(false) // the user spoke to the assistant; reopen the window when it finishes
  // while the assistant speaks (and a moment after, for the echo tail) finished phrases are its own voice: drop them
  const pausedRef = useRef(paused)
  const quietUntil = useRef(0)
  const nextWindow = useRef(0) // a one-off longer follow-up window (e.g. after the start-up greeting)
  useEffect(() => {
    if (pausedRef.current && !paused) {
      quietUntil.current = Date.now() + 900
      if (engaged.current) {
        engaged.current = false
        convoUntil.current = Date.now() + 900 + (nextWindow.current || opts.current.followUpMs)
        nextWindow.current = 0
      }
    }
    pausedRef.current = paused
  }, [paused])

  const silence = useCallback(() => {
    if (ttsSupported) window.speechSynthesis.cancel()
    bargeRef.current?.()
    setSpeaking(false)
  }, [ttsSupported])

  const stripWake = (text) => {
    const w = (opts.current.wakeWord || '').trim()
    const t = text.trim()
    if (!w) return t
    const re = new RegExp(
      `^(hey|ok|okay|hi|hello)?\\s*(${wakeAlternation(w, opts.current.exactWake)})\\b[\\s,.!]*`,
      'i',
    )
    return re.test(t) ? t.replace(re, '') || ' ' : null
  }

  const restart = useRef({ timer: 0, quickEnds: 0 })
  const startRec = useCallback(
    (continuous) => {
      if (!Recognition) return
      clearTimeout(restart.current.timer)
      clearTimeout(soon.current.timer)
      soon.current.done = ''
      const previous = recRef.current
      const rec = new Recognition()
      // Replace the session before aborting the old one: its late "end" event must not count as this one ending
      // (it used to restart the microphone, which ended the next session, and so on, several times a second).
      recRef.current = rec
      try {
        previous?.abort?.()
      } catch {
        /* ignore */
      }
      const isCurrent = () => recRef.current === rec
      const startedAt = Date.now()
      rec.lang = lang
      rec.interimResults = true
      rec.continuous = continuous
      rec.maxAlternatives = 4
      // barge-in: push-to-talk interrupts on any speech; hands-free only on the wake word or "stop", so the
      // assistant's own (loud) voice coming back through the microphone cannot cut itself off
      const interrupts = (t) =>
        !opts.current.isEcho?.(t) &&
        (!continuous ||
          opts.current.isUser?.(t) ||
          new RegExp(
            `\\b(${wakeAlternation(opts.current.wakeWord || opts.current.name, opts.current.exactWake)}|stop|ruko|bas)\\b`,
            'i',
          ).test(t))
      const doNow = (heard) => {
        const o = opts.current
        const open = o.handsFree && continuous
        if (!isCurrent() || soon.current.done || o.isEcho?.(heard)) return
        if (open && (pausedRef.current || Date.now() < quietUntil.current) && !barged.current) return
        let cmd = open ? stripWake(heard) : heard
        if (cmd === null && o.followUpMs && Date.now() < convoUntil.current) cmd = heard
        cmd = cmd?.trim()
        if (!cmd || !o.early(cmd)) return
        soon.current.done = cmd
        soon.current.at = Date.now()
        barged.current = false
        if (open && o.followUpMs) {
          engaged.current = true
          convoUntil.current = Date.now() + o.followUpMs
        }
        setInterim('')
        cbRef.current(cmd, 'voice', 1)
      }
      rec.onspeechstart = () => !continuous && isCurrent() && silence()
      rec.onresult = (e) => {
        if (!isCurrent()) return
        restart.current.quickEnds = 0
        setError('')
        setBlocked(false)
        let finalText = ''
        let interimText = ''
        let others = [] // other readings, when the phrase came in one piece
        let pieces = 0
        let conf = 1 // lowest recogniser confidence of the final pieces (0 = the browser did not say)
        for (let i = e.resultIndex; i < e.results.length; i++) {
          const r = e.results[i]
          if (r.isFinal) {
            finalText += r[0].transcript
            pieces += 1
            others = Array.from({ length: r.length || 1 }, (_, n) => r[n]?.transcript?.trim()).filter(Boolean)
            if (r[0].confidence > 0) conf = Math.min(conf, r[0].confidence)
          } else interimText += r[0].transcript
        }
        clearTimeout(soon.current.timer)
        if (soon.current.done && Date.now() - soon.current.at > EARLY_KEEP) soon.current.done = ''
        if (interimText && !finalText && opts.current.early && !soon.current.done)
          soon.current.timer = setTimeout(() => doNow(interimText), EARLY_MS)
        if (interimText) {
          if (interrupts(interimText)) {
            if (pausedRef.current) barged.current = true
            silence()
          }
          // what the box shows is what the user says: the assistant's own voice, heard back, is not written there
          const overlap = pausedRef.current || Date.now() < quietUntil.current
          const own = opts.current.isEcho?.(interimText) || (continuous && overlap && !barged.current)
          setInterim(own ? '' : interimText)
        }
        if (finalText.trim()) {
          setInterim('')
          if (soon.current.done) {
            const { done } = soon.current
            soon.current.done = ''
            const said = opts.current.handsFree && continuous ? (stripWake(finalText) ?? finalText) : finalText
            let rest = stillToDo(said.trim(), done)
            // more words with no "and": while a reply is being spoken they are that reply, heard back
            if (rest === null) rest = pausedRef.current || Date.now() < quietUntil.current ? '' : said.trim()
            if (!rest || opts.current.isEcho?.(rest)) return
            // the same breath as a command that was meant for the assistant: no wake word needed again
            return cbRef.current(rest, 'voice', conf)
          }
          if (pieces > 1) others = [finalText.trim()]
          if (opts.current.handsFree && continuous) {
            const overlap = pausedRef.current || Date.now() < quietUntil.current
            if (overlap && !barged.current) return // its own voice coming back
            barged.current = false
            if (opts.current.isEcho?.(finalText)) return // its own words, heard late through the speakers
            // the wake word is a rare name: when only another reading has it, that reading is the right one
            const named = others.find((o) => stripWake(o) !== null)
            if (named && stripWake(finalText) === null) finalText = named
            let cmd = stripWake(finalText)
            if (cmd === null && opts.current.followUpMs && Date.now() < convoUntil.current) cmd = finalText.trim()
            const words = cmd ? cmd.trim().split(/\s+/).filter(Boolean).length : 0
            if (cmd && cmd.trim() && words < opts.current.minWords) return // a cough, "hmm", one stray word
            if (cmd && opts.current.followUpMs) {
              engaged.current = true // the conversation continues after this reply
              convoUntil.current = Date.now() + opts.current.followUpMs
            }
            if (cmd && cmd.trim())
              cbRef.current(
                cmd.trim(),
                'voice',
                conf,
                ...readings(
                  cmd,
                  others.map((o) => stripWake(o) ?? o),
                ),
              )
            else if (cmd === ' ')
              cbRef.current('', 'voice') // wake word alone: "I'm listening"
            else if (cmd === null) opts.current.onIgnored?.(finalText.trim()) // never silently: say why
          } else {
            cbRef.current(finalText.trim(), 'voice', conf, ...readings(finalText, others))
          }
        }
      }
      rec.onerror = (e) => {
        if (!isCurrent()) return
        if (e.error === 'not-allowed' || e.error === 'service-not-allowed') {
          wantRef.current = false
          setBlocked(true)
          setError('Microphone permission was denied. Allow it in the browser to use voice.')
        } else if (e.error === 'audio-capture') {
          wantRef.current = false
          setBlocked(true)
          setError('No microphone was found. Connect one, then turn the mic on again.')
        } else if (e.error !== 'no-speech' && e.error !== 'aborted') {
          setError(
            e.error === 'network'
              ? 'Voice recognition cannot reach its online service. Trying again quietly in the background.'
              : `Voice error: ${e.error}`,
          )
        }
      }
      rec.onend = () => {
        if (!isCurrent()) return
        setInterim('')
        const handsFreeOn = continuous ? wantRef.current : opts.current.handsFree && resumeRef.current
        setPushing(false)
        if (!handsFreeOn) return setListening(false)
        // Browsers end a session after every short silence. Hands-free is still on, so `listening` stays true and
        // nothing on screen changes; a session that keeps dying at once is retried more and more slowly.
        resumeRef.current = false
        wantRef.current = true
        const quick = continuous && Date.now() - startedAt < 1500
        restart.current.quickEnds = quick ? restart.current.quickEnds + 1 : 0
        const wait = Math.min(15000, 250 * 2 ** Math.min(restart.current.quickEnds, 6))
        restart.current.timer = setTimeout(() => wantRef.current && startRec(true), wait)
      }
      try {
        rec.start()
        setListening(true)
        setPushing(!continuous)
      } catch {
        /* already started */
      }
    },
    [Recognition, lang, silence],
  )

  const listenOnce = useCallback(() => {
    wantRef.current = false
    resumeRef.current = true // when hands-free is on, go back to it after this one phrase
    restart.current.quickEnds = 0
    setError('')
    setBlocked(false)
    silence()
    startRec(false)
  }, [startRec, silence])

  const stopListening = useCallback(() => {
    wantRef.current = false
    resumeRef.current = false
    clearTimeout(restart.current.timer)
    try {
      recRef.current?.stop()
    } catch {
      /* ignore */
    }
    setPushing(false)
    setListening(false)
  }, [])

  // hands-free mode follows the setting
  useEffect(() => {
    if (handsFree && sttSupported) {
      wantRef.current = true
      restart.current.quickEnds = 0
      setError('')
      startRec(true)
    } else if (!handsFree && wantRef.current) {
      stopListening()
    }
  }, [handsFree, sttSupported, startRec, stopListening])

  useEffect(
    () => () => {
      wantRef.current = false
      resumeRef.current = false
      clearTimeout(restart.current.timer)
      clearTimeout(soon.current.timer)
      const rec = recRef.current
      recRef.current = null
      rec?.abort?.()
      if (ttsSupported) window.speechSynthesis.cancel()
    },
    [ttsSupported],
  )

  const speak = useCallback(
    (markdown) => {
      if (!ttsSupported || !markdown) return
      const plain = String(markdown)
        .replace(/```[\s\S]*?```/g, ' (code omitted) ')
        .replace(/[`*_#>|]/g, '')
        .replace(/\[(.*?)\]\(.*?\)/g, '$1')
        .slice(0, 1500)
      window.speechSynthesis.cancel()
      const u = new SpeechSynthesisUtterance(plain)
      u.lang = lang
      u.rate = rate
      u.onstart = () => setSpeaking(true)
      u.onend = () => setSpeaking(false)
      u.onerror = () => setSpeaking(false)
      window.speechSynthesis.speak(u)
    },
    [ttsSupported, lang, rate],
  )

  // Start a conversation without the wake word: the user can simply answer for `ms` after the assistant finishes
  // speaking (or from now, when nothing is being said). Used right after the start-up greeting.
  const engage = useCallback((ms = 15000) => {
    engaged.current = true
    nextWindow.current = ms
    convoUntil.current = Date.now() + ms
  }, [])

  return {
    sttSupported,
    ttsSupported,
    listening,
    pushing,
    speaking,
    interim,
    error,
    blocked,
    listenOnce,
    stopListening,
    speak,
    silence,
    engage,
  }
}
