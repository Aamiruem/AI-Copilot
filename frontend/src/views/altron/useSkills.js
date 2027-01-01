// What ALTRON does at once, without asking the AI model: steps on this PC, Pilot (it uses the mouse and keyboard),
// the camera (objects, people, expression, gestures), routines and app use. `quick(q)` returns null when a request is
// none of these, so the solution pipeline takes it; otherwise a promise of { reply, ok }.
import { useCallback, useEffect, useRef, useState } from 'react'
import { onPc } from '../../lib/computer'
import { handsStop } from '../../lib/hands'
import { useVisionEngine } from '../../lib/vision/engine'
import { asksExpression } from '../../lib/vision/scene'
import { DEFAULT_VISION } from '../jarvis/Eyes'
import { eyesCommand, useEyesDesk } from '../jarvis/eyesDesk'
import { usePcDesk } from '../jarvis/usePcDesk'
import { runPilot } from '../open-ultron/pilotRun'
import { bare, control, routine, stepsOf } from '../open-ultron/ultronSay'
import { makeAutomation, planAutomation, planText } from './Automate'
import { sectionFrom } from './sections'

const KEY = 'altron.vision'
const NO_CAMERA = 'I could not open the camera. Allow it from the lock icon in the address bar.'
// a problem to diagnose, not a step to carry out: the pipeline measures the PC and explains
const PROBLEM = /\b(?:slow|slowly|lag\w*|hang\w*|freez\w*|crash\w*|error|problem|not working|fix)\b/i
const SEE =
  /^(?:what (?:do|can) you see|what(?:'s| is) (?:this|that|in (?:front of you|my hand))|what am i (?:holding|doing)|who is (?:here|there)|how many (?:people|persons|objects)\b.*|is (?:anyone|somebody|someone) (?:here|there)|describe (?:the|this|my) (?:room|scene|place)|look (?:at (?:this|me)|around))$/i
const BROWSER = /^(?:open|launch|start)(?: up)? (?:my |the |a )?(?:web ?|default )?browser$/
const AUTOMATE = /^(?:create|make|build|set up|add)(?: me)? (?:an? |the )?(?:new )?automation\b.{6,}/i
const WORK =
  /^(?:prepare|set ?up|get ready|open)(?: me)? my (?:work(?:ing)? ?(?:environment|space|setup|place)|workspace)$/i
const NOW =
  /^what(?:'s| is)(?: happening| going on| running)(?: right now)?(?: on| in| with) (?:my|the|this) (?:pc|computer|laptop)(?: right now)?$/i
const THIS_ERROR = /^(?:fix|explain|solve|what(?:'s| is)) (?:this|the) (?:error|problem)(?: for me)?$/i
const ROOM = { files: 'files', terminal: 'pc', control: 'pc', health: 'monitor', rules: 'security' }
/** The page that shows what these steps find, or ''. */
const roomOf = (steps) => {
  for (const c of steps) {
    if (c.do === 'find') return 'files'
    if (c.do === 'check') return 'monitor'
    if (['term', 'server', 'explain'].includes(c.do)) return 'pc'
    if (c.do === 'view') return ROOM[c.value] || 'pc'
  }
  return ''
}
const wait = (ms) => new Promise((r) => setTimeout(r, ms))
const minutes = (s) =>
  s >= 3600 ? `${Math.floor(s / 3600)} h ${Math.floor((s % 3600) / 60)} min` : `${Math.max(1, Math.round(s / 60))} min`

export const YES = /^(?:yes|yeah|yep|sure|ok|okay|do it|go ahead|approve(?: it)?|haan?|ji haan|confirm)$/i
export const NO = /^(?:no|nope|don't|do not|decline|leave it|nahi|cancel it)$/i

function loadVision() {
  try {
    return { ...DEFAULT_VISION, detect_face: true, ...JSON.parse(localStorage.getItem(KEY) || '{}') }
  } catch {
    return { ...DEFAULT_VISION, detect_face: true }
  }
}

export function useSkills({
  pc,
  say,
  openEyes,
  onGesture,
  onAlert,
  learn,
  forget,
  speedUp,
  setLook,
  openRoom,
  onMade,
}) {
  const [vision, setVision] = useState(loadVision)
  const [pending, setPending] = useState(null) // { label, run } or, from Pilot, { label, decide }
  const [pilot, setPilot] = useState(null) // { task, steps: [{ text, state }], running }
  const pilotRun = useRef(null)
  const updateVision = useCallback((patch) => {
    setVision((v) => {
      const next = { ...v, ...patch }
      localStorage.setItem(KEY, JSON.stringify(next))
      return next
    })
  }, [])
  const eyes = useVisionEngine({ prefs: vision, onCommand: onGesture, onAlert })
  const eyesRef = useRef(eyes)
  eyesRef.current = eyes
  const look = useEyesDesk({ eyes, updateVision, open: openEyes })
  const askConfirm = useCallback((label, run) => setPending({ label, run }), [])
  const desk = usePcDesk({ open: () => {}, askConfirm, pending })
  useEffect(() => () => pilotRun.current?.abort(), [])

  /** The yes or no to the open question. Resolves with the words to say. */
  const decide = useCallback(
    async (yes) => {
      const p = pending
      setPending(null)
      if (!p) return ''
      if (p.decide) return p.decide(yes), ''
      return yes ? p.run() : 'Okay, I left it.'
    },
    [pending],
  )

  const halt = useCallback(() => {
    const working = Boolean(pilotRun.current)
    pilotRun.current?.abort()
    desk.halt()
    setPending((p) => (p?.decide?.(false), null))
    if (working) void handsStop().catch(() => {})
  }, [desk])

  const drive = async (task) => {
    if (!pc?.enabled)
      throw new Error(pc?.bridgeReason || pc?.reason || 'I can use the mouse only on your own Windows PC.')
    if (pilotRun.current) throw new Error('I am already using your PC. Say stop first.')
    const ctl = new AbortController()
    pilotRun.current = ctl
    const add = (step) =>
      setPilot((p) => ({
        ...p,
        steps: [
          ...p.steps
            .filter((x, i, l) => !['look', 'think'].includes(x.state) && !(step.state === 'ask' && i === l.length - 1))
            .map((x) => ({ ...x, was: true })),
          step,
        ],
      }))
    setPilot({ task, steps: [], running: true })
    try {
      const out = await runPilot({
        request: task,
        signal: ctl.signal,
        say,
        onStep: add,
        confirm: (label) =>
          new Promise((done) => {
            setPending({ label, decide: done })
            say(`${label}. Yes or no?`)
          }),
      })
      add({ text: out.text, state: out.ok ? 'done' : 'stopped' })
      return { reply: out.text, ok: out.ok }
    } catch (e) {
      add({ text: e.message, state: 'stopped' })
      throw e
    } finally {
      pilotRun.current = null
      setPending((p) => (p?.decide ? null : p))
      setPilot((p) => ({ ...p, running: false }))
    }
  }

  /** The question answered from the live picture; the AI model takes one closer look when that is not enough. */
  const see = async (q) => {
    const e = eyesRef.current
    if (!e.isLive()) {
      if (!(await e.start({ kind: 'camera' }))) throw new Error(NO_CAMERA)
      await e.waitForFrame()
    }
    let r = eyesRef.current.answer(q)
    if (asksExpression(q)) {
      let ready = 0 // looks since the face model is loaded: it loads on first use
      for (let i = 0; i < 40 && ready < 5 && (!r || r.actions.length) && eyesRef.current.isLive(); i++) {
        await wait(250)
        if (eyesRef.current.ui.models?.face === 'ready') ready++
        r = eyesRef.current.answer(q)
      }
      return r && !r.actions.length
        ? r.reply
        : 'I cannot see your face. Face the camera, with light on it, and ask me again.'
    }
    return r && !r.actions?.length ? r.reply : look.run({ do: 'inspect', value: q })
  }

  const own = async (c) => {
    switch (c.do) {
      case 'camera':
        if (!c.value) return eyesRef.current.stop(), 'My eyes are closed.'
        openEyes()
        if (!(await eyesRef.current.start({ kind: 'camera' }))) throw new Error(NO_CAMERA)
        return 'My eyes are open. Show me anything.'
      case 'learn':
        learn()
        return 'Read the three sentences, please.'
      case 'forget':
        forget()
        return 'I forgot your voice. I now answer everybody.'
      case 'usage': {
        const u = await onPc('/usage')
        if (!u.on && !u.apps.length)
          return 'I am not counting yet. Switch on “Count app use” in the Open Ultron settings and ask me later.'
        const top = u.apps.slice(0, 4).map((a) => `${a.name} for ${minutes(a.seconds)}`)
        return top.length ? `Today you used ${top.join(', ')}.` : 'Nothing is counted yet today.'
      }
      default: {
        const temp = (sure) => onPc('/temp', { method: 'POST', json: { sure }, timeout: 300000 })
        const r = await temp(false)
        if (r.done) return r.say
        askConfirm(r.ask, async () => (await temp(true)).say)
        return `${r.ask}. Shall I?`
      }
    }
  }

  /** "Create an automation that …": the plan in words first, made only after the yes. */
  const automate = async (q) => {
    const plan = await planAutomation(q)
    openRoom('automation')
    askConfirm(`Create the automation “${plan.title}”, ${plan.when}`, async () => {
      const r = await makeAutomation(q)
      onMade?.()
      return r.say
    })
    return `My plan: ${planText(plan)} Shall I create it?`
  }

  const begin = (steps, title) => {
    const room = roomOf(steps)
    if (room) openRoom(room)
    return desk.start(steps, { title, aloud: true })
  }

  const quick = (raw) => {
    const q = bare(raw).replace(/^(?:hey |ok |okay )?altron[\s,.!:]+/i, '')
    const low = q.toLowerCase()
    const done = (p) => Promise.resolve(p).then((r) => (typeof r === 'string' ? { reply: r, ok: true } : r))
    const page = low.match(
      /^(?:show |open |go to |switch to |change to )?(?:the )?(red|blue)(?: page| theme| colou?r| look)$/,
    )
    if (page) return setLook(page[1]), done(`The ${page[1]} page is open.`)
    const section = sectionFrom(low)
    if (section) return openRoom(section.id), done(`${section.name} is open.`)
    // the web address opens in whichever browser Windows uses
    if (BROWSER.test(low))
      return done(begin([{ do: 'hands', step: { kind: 'url', url: 'https://www.google.com' } }], 'Open the browser'))
    if (/^(?:please )?(?:speed up|boost|optimi[sz]e)(?: my| the| this)?(?: pc| computer| laptop)?$/.test(low))
      return done(speedUp())
    const c = control(q)
    if (/^(?:open|close) your eyes$/.test(low)) return done(own({ do: 'camera', value: low.startsWith('open') }))
    if (c?.do === 'pilot') {
      if (c.task) return done(drive(c.task))
      return done(
        c.value
          ? 'Tell me the job after the word Pilot. For example: Pilot, open Calculator and add 12 and 30.'
          : 'I am not using your mouse now.',
      )
    }
    if (c && ['camera', 'learn', 'forget', 'usage', 'temp'].includes(c.do)) return done(own(c))
    const r = routine(q)
    if (r?.say) return done(r.say)
    if (r) return done(begin(stepsOf(r.run) || [], q))
    const live = eyesRef.current.isLive()
    const cmd = eyesCommand(low, live)
    if (cmd) return done(look.run(cmd))
    if (SEE.test(q) || asksExpression(q)) return done(see(q))
    if (live) {
      const a = eyesRef.current.answer(q)
      if (a) return done(a.actions?.length ? see(q) : a.reply)
    }
    if (AUTOMATE.test(q)) return done(automate(q))
    if (NOW.test(q)) return done(begin([{ do: 'check' }], q))
    // "fix this error" with nothing else: the error is on the screen, and the browser asks which window to show me
    if (THIS_ERROR.test(q)) return done(begin([{ do: 'screen', question: q }], q))
    if (WORK.test(q))
      // what the person uses is opened by their own phrase (routine above); without one: the newest project, then its server
      return done(begin([{ do: 'project' }, { do: 'server', kind: 'any' }], 'Prepare my work environment'))
    if (PROBLEM.test(q)) return null
    const steps = stepsOf(q)
    return steps && done(begin(steps, q))
  }

  return {
    eyes,
    look,
    desk,
    vision,
    updateVision,
    pending,
    decide,
    askConfirm,
    pilot,
    clearPilot: () => setPilot(null),
    quick,
    halt,
  }
}
