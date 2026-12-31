// Everything the Eyes page can do, as one list of commands. The buttons and the voice use the same list, so whatever
// can be pressed can be said.
import { useCallback, useRef, useState } from 'react'
import { api } from '../../lib/api'
import { pictures } from '../../lib/vision/pictures'
import { latestDay } from '../../lib/vision/satellite'

const IT =
  '(?:this|that|it|these|this (?:thing|object|plant|leaf|wall|machine|device|phone|laptop|car|bike|skin|picture|photo|video|place))'
const rx = (s) => new RegExp(`^(?:${s})$`)
const INSPECT = rx(
  [
    `(?:check|inspect|examine|diagnose|scan|test|analy[sz]e) ${IT}(?: for (?:any )?(?:problems?|issues?|damage|faults?|illness|disease))?`,
    `(?:find|show|tell me|what are|what is|what's)(?: me)?(?: the| any)? (?:problems?|issues?|faults?|damage)(?: (?:with|in|on) ${IT})?`,
    `what(?: is|'s)? (?:wrong|the matter|happened)(?: with| to) ${IT}`,
    `is (?:there )?(?:anything|something) wrong(?: with ${IT})?`,
    `is ${IT} (?:ill|sick|healthy|damaged|broken|infected|ok|okay|leaking|cracked|rotten|spoiled|faulty|in good condition)`,
    `how (?:do|can|should) (?:i|we) (?:fix|repair|solve|treat|improve) ${IT}`,
    `(?:fix|solve|improve) ${IT}`,
    `(?:tell me (?:everything )?about|explain|understand) ${IT}(?: (?:fully|completely|in full))?`,
    `(?:is(?: ?me|ko)?|ye|yeh|isme|ismein) (?:kya )?(?:problem|dikkat|kharabi|bimari|galat)(?: kya)? (?:hai|he)`,
    `(?:ye|yeh|isko|ise) (?:check|test|jaanch) (?:karo|kar do|kijiye)`,
    `(?:isko|ise|ye|yeh) (?:kaise )?(?:thik|theek) (?:kaise )?(?:kare|karen|karo|karu)`,
  ].join('|'),
)
const START = '(?:start|begin|turn on|shuru karo|chalu karo)'
const END = '(?:stop|end|turn off|band karo|roko)'
const GUARD = '(?:watching|the watch|watch mode|guard mode|guarding|surveillance|monitoring|security mode|nigrani)'
const onOff = (t, start, end) => (rx(start).test(t) ? true : rx(end).test(t) ? false : null)

/** The command some words stand for, or null. at: is the Eyes page open or the camera on. */
export function eyesCommand(low, at = false) {
  const t = low.replace(/^please /, '').replace(/ (?:please|now)$/, '')
  if (INSPECT.test(t)) return { do: 'inspect', value: low }
  const guard = onOff(
    t,
    `${START} ${GUARD}|(?:guard|watch|keep an eye on|keep watch over) (?:the|my|this) (?:room|house|home|door|shop|office|place|area|desk|baby|car)|nigrani (?:karo|rakho|shuru karo|chalu karo|start karo)`,
    `${END} ${GUARD}|nigrani (?:band karo|roko|stop karo)`,
  )
  if (guard !== null) return { do: 'watch', value: guard }
  if (
    /^(?:what (?:did you (?:see|notice)|happened)(?: while i was (?:away|gone))|did anything happen|(?:show|any)(?: me)?(?: the| my)? (?:alerts|evidence|recordings of movement)|did (?:anyone|someone|anybody) come)$/.test(
      t,
    )
  )
    return { do: 'report' }
  const hear = onOff(
    t,
    '(?:start )?listen(?:ing)? (?:for|to) (?:the )?(?:sounds?|noises?)',
    'stop listening (?:for|to) (?:the )?(?:sounds?|noises?)',
  )
  if (hear !== null) return { do: 'hear', value: hear }
  if (
    /^(?:what(?: is|'s)? (?:that|this) (?:sound|noise)|what(?: is|'s)? wrong with (?:this|that|the) (?:sound|noise)|check (?:this|that|the) (?:sound|noise)|what (?:do|can) you hear|ye kaisi awaaz hai)$/.test(
      t,
    )
  )
    return { do: 'sound' }
  let m =
    t.match(
      /^(?:show|open|give)(?: me)?(?: a| the)? (?:satellite|sky|space|aerial)(?: (?:view|picture|image|photo|map))?s?(?: (?:of|for|over|from) (.+))?$/,
    ) || t.match(/^(?:show|look at)(?: me)? (.+?) (?:from (?:space|above|the sky)|on (?:the )?satellite|by satellite)$/)
  if (m) return { do: 'satellite', value: m[1] || '' }
  // from here on the words are common, so they count only while the eyes are in use
  if (!at) return null
  if (/^(?:take|click|save)(?: a| the| my)? (?:photo|picture|pic|snapshot)$|^photo (?:lo|khicho)$/.test(t))
    return { do: 'photo' }
  const rec = onOff(
    t,
    '(?:start )?record(?:ing)?(?: (?:a |the )?video)?',
    '(?:stop|end|finish) (?:the )?(?:video )?recording',
  )
  if (rec !== null) return { do: 'record', value: rec }
  const torch = onOff(
    t,
    '(?:turn |switch )?(?:on )?(?:the )?(?:torch|flash ?light|flash)(?: on)?',
    '(?:turn |switch )(?:off (?:the )?(?:torch|flash ?light|flash)|(?:the )?(?:torch|flash ?light|flash) off)|(?:torch|flash ?light|flash) off',
  )
  if (torch !== null) return { do: 'torch', value: torch }
  if ((m = t.match(/^zoom (?:(in|out)(?: more)?|(?:to )?(\d+(?:\.\d+)?)(?: ?x| times)?|(?:reset|normal))$/)))
    return { do: 'zoom', value: m[1] || (m[2] ? Number(m[2]) : 1) }
  if (/^(?:reset (?:the )?zoom|no zoom)$/.test(t)) return { do: 'zoom', value: 1 }
  if (/^(?:switch|change|flip|turn)(?: to)?(?: the)?(?: (?:other|front|back|next))? camera$/.test(t))
    return { do: 'camera' }
  if (/^(?:freeze|pause)(?: (?:the )?(?:camera|picture|video|it))?$/.test(t)) return { do: 'freeze', value: true }
  if (/^(?:unfreeze|resume(?: the)? (?:camera|video))$/.test(t)) return { do: 'freeze', value: false }
  if (/^(?:best|better|high(?:est)?|full)(?: camera| picture| video)? quality$/.test(t))
    return { do: 'quality', value: 'best' }
  if (/^(?:make (?:it|the picture) )?(?:brighter)$|^brighten(?: it| the picture)?$/.test(t))
    return { do: 'bright', value: true }
  if (/^(?:make (?:it|the picture) )?(?:darker|normal light)$/.test(t)) return { do: 'bright', value: false }
  if (/^(?:closer|go closer|nearer)$/.test(t)) return { do: 'sat', value: 'near' }
  if (/^(?:wider|go wider|further away)$/.test(t)) return { do: 'sat', value: 'wide' }
  if (/^(?:show )?(?:the )?(?:daily|latest|nasa|weather) (?:picture|view|image|satellite)$/.test(t))
    return { do: 'sat', value: 'daily' }
  if (/^(?:show )?(?:the )?(?:detailed|sharp|close) (?:picture|view|image|map)$/.test(t))
    return { do: 'sat', value: 'detail' }
  if (/^(?:show )?(?:the )?(?:day before|previous day)$/.test(t)) return { do: 'sat', value: 'before' }
  if (/^(?:show )?(?:the )?(?:day after|next day)$/.test(t)) return { do: 'sat', value: 'after' }
  if (/^(?:hide|close|clear) (?:the )?(?:answer|result|report)$/.test(t)) return { do: 'clear' }
  return null
}

const BODY = new Set(['body', 'animal'])
/** What is said aloud: the thing, the problem that matters most, the first step. The page shows the rest. */
export function spoken(r) {
  const out = [r.name && !r.summary.toLowerCase().includes(r.name.toLowerCase()) ? `${r.name}.` : '', r.summary]
  const p = r.problems[0]
  if (p) {
    const more = r.problems.length - 1
    out.push(
      `${p.sure === 'low' ? 'It may be' : 'I found'}: ${p.title}.`,
      p.steps[0] ? `First step: ${p.steps[0]}` : '',
    )
    if (more) out.push(`There ${more === 1 ? 'is one more point' : `are ${more} more points`} on the page.`)
  } else if (r.state === 'good') out.push('I see no problem.')
  if (r.expert && (p || BODY.has(r.subject))) out.push(r.expert)
  else if (r.closer && r.state === 'unclear') out.push(r.closer)
  return out
    .filter(Boolean)
    .map((x) => (/[.!?।]$/.test(x) ? x : `${x}.`))
    .join(' ')
}

const time = (t) => new Date(t).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })
/** What happened while watching, in words. */
export function report(evidence, since = 0) {
  const list = evidence.filter((e) => e.t >= since)
  if (!list.length) return 'Nothing happened. I have no alerts.'
  const n = (k) => list.filter((e) => e.kind === k).length
  const parts = [
    [n('person'), 'with a person'],
    [n('motion'), 'with movement'],
    [n('sound'), 'by sound'],
  ].filter(([c]) => c)
  return `${list.length} alert${list.length === 1 ? '' : 's'}: ${parts.map(([c, w]) => `${c} ${w}`).join(', ')}. The last one was at ${time(list[0].t)}: ${list[0].text}`
}

const sleep = (ms) => new Promise((ok) => setTimeout(ok, ms))

export function useEyesDesk({ eyes, updateVision, open }) {
  const [look, setLook] = useState({ busy: '', r: null, refs: null, q: '', error: '' })
  const last = useRef(null) // the picture or the sounds of the last answer, for follow-up questions
  const turn = useRef(0)
  const live = useRef(eyes)
  live.current = eyes

  const inspect = useCallback(async (q = '', opts = {}) => {
    const e = live.current
    const id = ++turn.current
    const mine = () => id === turn.current
    setLook((l) => ({ ...l, busy: opts.sound ? 'Thinking about the sound' : 'Looking closely', q, error: '' }))
    try {
      if (!opts.image && !opts.sound && !e.isLive()) {
        if (!(await e.start({ kind: 'camera' })))
          throw new Error('I could not open the camera. Check the camera permission for this site.')
        await sleep(1200) // the camera needs a moment to set its light and focus
      }
      const r = await e.inspect(q, opts)
      const text = spoken(r)
      if (!mine()) return text
      last.current = r.image ? { image: r.image } : opts
      setLook({ busy: '', r: { ...r, at: Date.now() }, refs: null, q, error: '' })
      // the answer is on screen now; the pictures and pages follow. Names only, never the user's picture
      const names = r.subject === 'body' ? [] : r.wiki
      const query = [r.problems[0]?.title, r.name].filter(Boolean).join(' ')
      const add = (part) =>
        mine() && setLook((l) => ({ ...l, refs: { pictures: [], sources: [], ...l.refs, ...part } }))
      if (r.subject === 'document' || !query) add({})
      else {
        void pictures(names).then((list) => add({ pictures: list }))
        api('/api/jarvis/vision/references', { method: 'POST', json: { query: query.slice(0, 300) } })
          .then(add)
          .catch(() => add({}))
      }
      return text
    } catch (err) {
      if (mine()) setLook((l) => ({ ...l, busy: '', error: err.message }))
      throw err
    }
  }, [])

  const goTo = useCallback(async (place, patch = {}) => {
    const e = live.current
    const now = e.ui.place
    let at = now
    if (place) at = await api(`/api/jarvis/vision/place?q=${encodeURIComponent(place)}`)
    if (!at) throw new Error('Tell me the place, for example “satellite view of Jaipur”.')
    const { name, lat, lon } = at
    const base = place ? {} : { layer: now.layer, span: now.span, date: now.date }
    if (!(await e.start({ kind: 'satellite', name, lat, lon, ...base, ...patch })))
      throw new Error('The picture did not load.')
    return name.split(',').slice(0, 2).join(',')
  }, [])

  /** Runs one command and returns the words to say. Throws with a plain reason when it did not work. */
  const run = useCallback(
    async (cmd) => {
      const e = live.current
      const v = cmd.value
      const need = () => {
        if (!e.isLive()) throw new Error('The camera is off. Say “open your eyes” first.')
      }
      switch (cmd.do) {
        case 'inspect':
          open()
          return inspect(v)
        case 'again':
          return inspect(v, last.current || {})
        case 'picture':
          return inspect(v.q || 'What is happening here? Is anything wrong?', { image: v.image })
        case 'watch': {
          if (!v)
            return (await e.watch(false))
              ? `I stopped watching. ${report(e.ui.evidence, e.ui.watchSince)}`
              : 'I was not watching.'
          open()
          if (!(await e.watch(true)))
            throw new Error('I could not open the camera. Check the camera permission for this site.')
          return 'I am watching. I will tell you when something moves, and keep a picture of it on this device.'
        }
        case 'report':
          open()
          return report(e.ui.evidence)
        case 'hear':
          await e.hear(v)
          return v ? 'I am listening for sounds.' : 'I stopped listening for sounds.'
        case 'sound': {
          if (!e.ui.hearing) {
            await e.hear(true)
            await sleep(5000)
          }
          const heard = live.current.heardText()
          if (!heard) return 'I hear nothing special. Bring me closer to the sound and ask again.'
          open()
          return inspect('What is this sound? Does it point to a problem, and what should I do?', { sound: heard })
        }
        case 'again-sound':
          return inspect('What is this sound? Does it point to a problem, and what should I do?', { sound: v })
        case 'satellite': {
          open()
          if (!v && !e.ui.place) return 'Which place? Say “satellite view of Jaipur”, for example.'
          return `Here is ${await goTo(v)} from above. ${v ? 'It is a sharp picture, but not live.' : ''}`.trim()
        }
        case 'sat': {
          const p = e.ui.place
          if (!p) throw new Error('Open a satellite view first.')
          const day = (n) => new Date(Date.parse(p.date || latestDay()) + n * 86400000).toISOString().slice(0, 10)
          if (v === 'after' && day(1) > latestDay()) return 'This is the newest picture.'
          const patch = {
            near: { span: p.span / 2 },
            wide: { span: p.span * 2 },
            daily: { layer: 'daily', span: 0, date: '' },
            detail: { layer: 'detail', span: 0, date: '' },
            before: { layer: 'daily', span: p.layer === 'daily' ? p.span : 0, date: day(-1) },
            after: { layer: 'daily', span: p.layer === 'daily' ? p.span : 0, date: day(1) },
          }[v]
          await goTo('', patch)
          return { near: 'Closer.', wide: 'Wider.', daily: 'This is the picture of the day from NASA.' }[v] || 'Done.'
        }
        case 'photo':
          need()
          e.snapshot(false)
          return 'Photo saved to your downloads.'
        case 'record':
          need()
          if (!v) return e.stopRecording(), 'The video is in your downloads.'
          if (!e.startRecording()) throw new Error('This source cannot be recorded.')
          return 'Recording. Say stop recording when you are done.'
        case 'torch':
          need()
          if (!(await e.setTorch(v))) throw new Error('This camera has no light.')
          return v ? 'Light on.' : 'Light off.'
        case 'zoom':
          need()
          if (v === 'in' || v === 'out') e.zoomBy(v === 'in' ? 1.5 : 1 / 1.5)
          else e.zoomTo(v)
          return v === 1 ? 'Normal view.' : 'Done.'
        case 'camera':
          if (!(await e.nextCamera())) throw new Error('I found only one camera.')
          return 'This is the other camera.'
        case 'freeze':
          need()
          if (v) e.pause()
          else e.resume()
          return v ? 'Picture frozen.' : 'Live again.'
        case 'quality':
          updateVision({ quality: v })
          await sleep(50) // the engine reads the new setting on the next render
          if (e.isLive() && e.ui.kind === 'camera') await e.start({ kind: 'camera', deviceId: e.ui.deviceId })
          return 'The camera now gives its best picture.'
        case 'bright':
          updateVision({ brighten: v })
          return v ? 'I brighten the picture when it is dark.' : 'I show the light as it is.'
        case 'clear':
          turn.current++
          setLook({ busy: '', r: null, refs: null, q: '', error: '' })
          return 'Cleared.'
        default:
          throw new Error('I do not know that one.')
      }
    },
    [inspect, goTo, updateVision, open],
  )
  return { look, run }
}
