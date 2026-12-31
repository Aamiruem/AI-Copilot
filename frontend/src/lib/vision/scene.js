// JARVIS visual understanding: turns detector state into natural answers ("what can you see", "where is my
// phone", "count the people", "what is this", "track that", "what is happening") and into a compact text context
// for the language model, so follow-up questions work without re-uploading anything.
//
// state = { objects: [{id, label, score, box, motion}], people, hands: [{gesture, lm, box}], pointing: {x,y,dx,dy},
//           poses: [{posture, activities, facing, motion}], faces: [{head, gaze}], ocr: {text}, qr: {text},
//           events: [{t, text}], selectedId, checklist: [labels], live }

const NAMES = {
  'cell phone': 'mobile phone',
  tv: 'TV or monitor',
  'dining table': 'table',
  couch: 'sofa',
  'potted plant': 'potted plant',
  'sports ball': 'ball',
  'wine glass': 'glass',
  'hair drier': 'hair dryer',
}
const PLURAL = {
  person: 'people',
  knife: 'knives',
  mouse: 'mice',
  'mobile phone': 'mobile phones',
  bus: 'buses',
  sofa: 'sofas',
  glass: 'glasses',
  bench: 'benches',
  sandwich: 'sandwiches',
  'TV or monitor': 'TVs or monitors',
  'hair dryer': 'hair dryers',
  toothbrush: 'toothbrushes',
  dish: 'dishes',
  couch: 'couches',
}
// spoken words -> COCO labels
const SYNONYMS = {
  phone: 'cell phone',
  mobile: 'cell phone',
  'mobile phone': 'cell phone',
  smartphone: 'cell phone',
  cellphone: 'cell phone',
  monitor: 'tv',
  screen: 'tv',
  television: 'tv',
  tv: 'tv',
  display: 'tv',
  computer: 'laptop',
  notebook: 'laptop',
  mug: 'cup',
  glass: 'cup',
  coffee: 'cup',
  sofa: 'couch',
  table: 'dining table',
  desk: 'dining table',
  plant: 'potted plant',
  people: 'person',
  persons: 'person',
  person: 'person',
  man: 'person',
  woman: 'person',
  human: 'person',
  humans: 'person',
  someone: 'person',
  anybody: 'person',
  anyone: 'person',
  somebody: 'person',
  kid: 'person',
  child: 'person',
  bike: 'bicycle',
  motorbike: 'motorcycle',
  scooter: 'motorcycle',
  puppy: 'dog',
  kitten: 'cat',
  ball: 'sports ball',
  remote: 'remote',
  bag: 'handbag',
  purse: 'handbag',
  backpack: 'backpack',
  specs: 'cup',
}
const NUM = ['no', 'one', 'two', 'three', 'four', 'five', 'six', 'seven', 'eight', 'nine', 'ten']

export const friendly = (label) => NAMES[label] || label
const cap = (s) => s[0].toUpperCase() + s.slice(1)
export function plural(name, n) {
  if (n === 1) return name
  return PLURAL[name] || (/(s|x|ch|sh)$/.test(name) ? `${name}es` : `${name}s`)
}
export const countWord = (n) => (n <= 10 ? NUM[n] : String(n))
const article = (w) => (/^[aeiou]/i.test(w) && !/^(uni|one|use)/i.test(w) ? 'an' : 'a')
export function phrase(name, n) {
  return n === 1 ? `${article(name)} ${name}` : `${countWord(n)} ${plural(name, n)}`
}
export function joinList(items) {
  if (items.length <= 1) return items.join('')
  return `${items.slice(0, -1).join(', ')} and ${items[items.length - 1]}`
}

/** "on the left", "in the top right", "in the centre", plus near/far from apparent size. */
export function where(box) {
  const cx = box.x + box.w / 2
  const cy = box.y + box.h / 2
  const h = cx < 0.35 ? 'left' : cx > 0.65 ? 'right' : 'centre'
  const v = cy < 0.35 ? 'top' : cy > 0.65 ? 'bottom' : ''
  let s = h === 'centre' && !v ? 'in the centre' : v ? `in the ${v}${h === 'centre' ? '' : ` ${h}`}` : `on the ${h}`
  const area = box.w * box.h
  if (area > 0.3) s += ', close to the camera'
  else if (area < 0.004) s += ', far away or small'
  return s
}

export function resolveLabel(word, labels) {
  const w = word
    .toLowerCase()
    .trim()
    .replace(/^(my|the|a|an|any|all)\s+/, '')
    .replace(/[?.!]+$/, '')
  if (!w) return null
  if (SYNONYMS[w]) return SYNONYMS[w]
  const all = new Set([...labels, ...Object.values(SYNONYMS)])
  for (const l of all) if (l === w || friendly(l) === w || plural(friendly(l), 2) === w || plural(l, 2) === w) return l
  const forms = [w.replace(/ies$/, 'y'), w.replace(/s$/, ''), w.replace(/es$/, '')]
  for (const f of forms) {
    if (SYNONYMS[f]) return SYNONYMS[f]
    for (const l of all) if (l === f || friendly(l) === f) return l
  }
  return forms[1] || w
}

export function counts(objects) {
  const c = {}
  for (const o of objects) c[o.label] = (c[o.label] || 0) + 1
  return c
}

function inventory(state, { skipPeople = false } = {}) {
  const c = counts(state.objects)
  const people = peopleCount(state)
  const parts = []
  if (!skipPeople && people) parts.push(phrase('person', people))
  for (const [label, n] of Object.entries(c).sort((a, b) => b[1] - a[1])) {
    if (label === 'person') continue
    parts.push(phrase(friendly(label), n))
  }
  return parts
}

export const peopleCount = (s) => Math.max(s.objects.filter((o) => o.label === 'person').length, s.poses?.length || 0)

/** The object the user means by "this/that": pointed at, held in the hand, selected, or the most prominent. */
export function targetObject(state) {
  const objs = state.objects.filter((o) => o.label !== 'person')
  if (!objs.length) return { obj: null, how: '' }
  if (state.pointing) {
    const { x, y, dx, dy } = state.pointing
    const len = Math.hypot(dx, dy) || 1
    for (let s = 0.02; s < 1.2; s += 0.02) {
      const px = x + (dx / len) * s
      const py = y + (dy / len) * s
      if (px < 0 || py < 0 || px > 1 || py > 1) break
      const hit = objs.find((o) => px >= o.box.x && px <= o.box.x + o.box.w && py >= o.box.y && py <= o.box.y + o.box.h)
      if (hit) return { obj: hit, how: 'you are pointing at' }
    }
  }
  for (const h of state.hands || []) {
    if (!h.box) continue
    const held = objs
      .map((o) => {
        const ix = Math.max(0, Math.min(o.box.x + o.box.w, h.box.x + h.box.w) - Math.max(o.box.x, h.box.x))
        const iy = Math.max(0, Math.min(o.box.y + o.box.h, h.box.y + h.box.h) - Math.max(o.box.y, h.box.y))
        return { o, ov: ix * iy }
      })
      .filter((e) => e.ov > 0)
      .sort((a, b) => b.ov - a.ov)[0]
    if (held) return { obj: held.o, how: 'you are holding' }
  }
  const sel = objs.find((o) => o.id === state.selectedId)
  if (sel) return { obj: sel, how: 'the selected object is' }
  const scored = objs
    .map((o) => {
      const c = { x: o.box.x + o.box.w / 2, y: o.box.y + o.box.h / 2 }
      return { o, s: o.box.w * o.box.h * 2 - Math.hypot(c.x - 0.5, c.y - 0.5) + o.score * 0.2 }
    })
    .sort((a, b) => b.s - a.s)
  return { obj: scored[0].o, how: 'the most prominent object is' }
}

function activities(state, { fallback = true } = {}) {
  const out = []
  const n = peopleCount(state)
  ;(state.poses || []).forEach((p, i) => {
    const who = state.poses.length > 1 ? `Person ${i + 1}` : 'The person in view'
    const bits = []
    if (p.posture && p.posture !== 'unknown')
      bits.push(p.posture === 'upper body visible' ? 'is visible from the waist up' : `is ${p.posture}`)
    if (p.motion && p.motion !== 'still') bits.push(`is ${p.motion}`)
    for (const a of p.activities || [])
      if (!['walking', 'running'].includes(a) || !bits.some((b) => b.includes(a)))
        bits.push(a.startsWith('a hand') || a.startsWith('both') ? `has ${a}` : `is ${a}`)
    if (p.facing && p.facing !== 'unknown')
      bits.push(p.facing === 'facing the camera' ? 'is facing the camera' : `is ${p.facing}`)
    if (bits.length) out.push(`${who} ${joinList([...new Set(bits)])}.`)
  })
  if (fallback && !out.length && n)
    out.push(`${n === 1 ? 'One person is' : `${cap(countWord(n))} people are`} in view.`)
  for (const h of state.hands || []) if (h.gesture) out.push(`A hand is showing ${gestureName(h.gesture)}.`)
  const moving = state.objects.filter(
    (o) => o.label !== 'person' && o.motion && !['still', 'occluded'].includes(o.motion),
  )
  for (const o of moving.slice(0, 3)) out.push(`The ${friendly(o.label)} is ${o.motion}.`)
  return out
}

const GESTURE_NAMES = {
  open_palm: 'an open palm',
  fist: 'a closed fist',
  thumbs_up: 'a thumbs up',
  thumbs_down: 'a thumbs down',
  point_up: 'one finger pointing up',
  point_left: 'a finger pointing left',
  point_right: 'a finger pointing right',
  point_down: 'a finger pointing down',
  victory: 'two fingers, a victory sign',
  three_fingers: 'three fingers',
  four_fingers: 'four fingers',
  i_love_you: 'the I-love-you sign',
}
export const gestureName = (g) => GESTURE_NAMES[g] || g.replace(/_/g, ' ')

/** Natural description of the scene (what JARVIS says for "what can you see?"). */
// Below this detector score an object is mentioned as "possibly", never as a confirmed fact.
export const UNSURE = 0.6
export function describe(state) {
  const sure = state.objects.filter((o) => (o.score ?? 1) >= UNSURE)
  const sureLabels = new Set(sure.map((o) => o.label))
  const maybe = [
    ...new Set(
      state.objects.filter((o) => (o.score ?? 1) < UNSURE && !sureLabels.has(o.label)).map((o) => friendly(o.label)),
    ),
  ]
  const items = inventory({ ...state, objects: sure })
  if (!items.length && !maybe.length)
    return "I don't see any objects I can recognise right now. Try more light, or move closer."
  let s = items.length ? `I can see ${joinList(items)}.` : "I can't clearly make out any objects yet."
  if (maybe.length) s += ` Possibly ${joinList(maybe.map((n) => phrase(n, 1)))}, but I'm not sure.`
  const nonPeople = sure.filter((o) => o.label !== 'person').length
  if (nonPeople >= 2) s += ` That's ${countWord(nonPeople)} clearly visible objects.`
  const where2 = sure
    .filter((o) => o.label !== 'person')
    .sort((a, b) => b.box.w * b.box.h - a.box.w * a.box.h)
    .slice(0, 3)
    .map((o) => `the ${friendly(o.label)} is ${where(o.box)}`)
  if (where2.length) s += ` ${where2[0][0].toUpperCase()}${joinList(where2).slice(1)}.`
  const act = activities(state, { fallback: false }).slice(0, 2)
  if (act.length) s += ` ${act.join(' ')}`
  return s
}

const strip = (q) =>
  q
    .toLowerCase()
    .replace(/^(hey |ok |okay )?jarvis[,!.]?\s*/, '')
    .replace(/^(please|can you|could you|tell me)\s+/, '')
    .replace(/[?!.]+$/, '')
    .trim()

/**
 * Answer a visual question on-device. Returns null when the question is not visual (the language model
 * then answers it, with contextText() attached).
 * Result: {reply, actions: [{type: 'ocr'|'qr'|'describe_detail'|'track'|'untrack', id?}]}
 */
// Questions about how something looks or works can't be answered from detector labels alone: they need a real look
// at the frame by the vision-language model (never a guess from the label list).
export const LOOK_RX =
  /\b(damaged|broken|cracked|scratch(ed|es)?|dent(ed)?|condition|colou?rs?|brand|which model|what model|material|made of|compare|comparison|difference between|similar|how (does|do|would) (this|that|it|these|they) work|explain how (this|that|it)|what is it used for|how do i use (this|that|it)|describe (the|this|my) (room|desk|place|surroundings|office)|clean or dirty|is (it|this|that) (clean|dirty|new|old|safe|working|ripe|fresh|real|fake)|what does (it|this|that) look like|look like)\b/
export const needsLook = (q) => LOOK_RX.test(q)

const IT = '(?:this|that|it)(?: (?:object|thing|item|product))?'
const LOOKUP_RX = new RegExp(
  `^(?:look ${IT} up|look up ${IT}|(?:search|google)(?: for)? ${IT}|find ${IT} (?:online|on the (?:web|internet)|in the browser)|` +
    `where can i buy ${IT}|how much (?:is|does) ${IT}(?: cost)?|what does ${IT} cost|(?:what is|identify) ${IT} and .+|` +
    `how (?:do|can|should) (?:i|we) (?:fix|repair|clean|use|open|install|solve|remove) ${IT}|(?:fix|solve) ${IT}(?: problem)?|` +
    `(?:find|give me) (?:a|the) solution(?: (?:for|to) ${IT})?(?: problem)?|how to (?:fix|repair|clean|use|solve) ${IT})` +
    `(?: (?:online|on the (?:web|internet)|in the browser))?$`,
)
/** "Look this up", "how do I fix this": name the object in view, search the web for it, answer. */
export const wantsLookup = (q) => LOOKUP_RX.test(strip(q))

const FACE_RX =
  /^(how do i look|am i (smiling|happy|sad|angry|upset|surprised|tense)|what('s| is) my (mood|expression|emotion)|(see|read|check|detect) my (face|mood|emotions?|expression|feelings?)|how am i feeling|how do i feel)( now| right now| today)?$/
/** A question about the user's own expression. */
export const asksExpression = (q) => FACE_RX.test(strip(q))

export const EXPRESSIONS = {
  smiling: "You're smiling, so you look happy.",
  surprised: 'Your eyebrows are up and your mouth is open: you look surprised.',
  sad: 'The corners of your mouth are down: you look a little sad.',
  tense: 'Your eyebrows are drawn together: you look focused or annoyed.',
  neutral: 'Your face is relaxed and neutral.',
}
function expressionAnswer(state) {
  const faces = state.faces || []
  if (!faces.length) return { reply: 'Let me look at your face.', actions: [{ type: 'face' }] }
  if (faces.length > 1)
    return { reply: 'I see more than one face. Ask me again when only you are in view.', actions: [] }
  const seen = EXPRESSIONS[faces[0].expression]
  if (!seen) return { reply: "I can't read your expression. Face the camera, with light on your face.", actions: [] }
  const care = ['sad', 'tense'].includes(faces[0].expression) ? ' Do you want to talk about it?' : ''
  return { reply: `${seen} I only see your expression, not how you really feel.${care}`, actions: [] }
}

const SMALL_THINGS =
  /^(my|the|a|an) (car |house |door |bike |reading |sun)?(keys?|wallet|glasses|spectacles|specs|charger|cable|pen|pencil|ring|watch|earphones|headphones|earbuds|airpods|medicines?|tablets|pills|mask|card|id card|passport|coins?|screwdriver|tools?|lighter|matches|comb|brush|torch|battery|batteries)$/

export function answer(question, state) {
  const q = strip(question)
  const labels = state.objects.map((o) => o.label)
  let m
  if (wantsLookup(q)) return { reply: 'Let me look that up.', actions: [{ type: 'lookup' }] }
  if (asksExpression(q)) return expressionAnswer(state)
  if (
    /^(what (can|do) you see|(detect|list|show( me)?) (all )?(the )?objects|what('s| is) (in front of (me|you)|around (me|you)|on (the )?(camera|screen))|describe (everything|the scene|what you see|my surroundings|everything around me)|look around|what are you looking at)/.test(
      q,
    )
  )
    return { reply: describe(state), actions: [] }
  if (/(in detail|closely|detailed description|describe (this|it|the image) (fully|properly))/.test(q) || needsLook(q))
    return { reply: 'Let me take a closer look.', actions: [{ type: 'describe_detail' }] }
  if (/(scan|read|open) (the |this |that )?qr( code)?/.test(q))
    return { reply: 'Scanning for a QR code.', actions: [{ type: 'qr' }] }
  if (
    /^(read (this|that|it|the text|the document|the label|out)|what does (it|this|that) say|scan (the |this )?(text|document|page)|extract (the )?text|ocr)/.test(
      q,
    )
  )
    return { reply: 'Reading the text in view.', actions: [{ type: 'ocr' }] }
  if (/^(stop tracking|untrack|forget (the )?selection)/.test(q))
    return { reply: 'Stopped tracking.', actions: [{ type: 'untrack' }] }
  if ((m = q.match(/^(?:track|follow|lock on(?: to)?)\s+(.+)$/))) {
    const what = m[1]
    if (/my hand|the hand/.test(what))
      return { reply: 'Following your hand.', actions: [{ type: 'track', id: 'hand' }] }
    if (/^(that|this|it)( object)?$/.test(what)) {
      const { obj, how } = targetObject(state)
      if (!obj) return { reply: "I don't see an object to track.", actions: [] }
      return {
        reply:
          `Tracking the ${friendly(obj.label)} ${how === 'you are pointing at' ? 'you are pointing at' : ''}`.trim() +
          '.',
        actions: [{ type: 'track', id: obj.id }],
      }
    }
    const label = resolveLabel(what, labels)
    const obj = state.objects.find((o) => o.label === label)
    if (!obj) return { reply: `I can't see a ${friendly(label)} right now.`, actions: [] }
    return { reply: `Tracking the ${friendly(label)}, ${where(obj.box)}.`, actions: [{ type: 'track', id: obj.id }] }
  }
  if (
    /^(how many (people|persons|humans)|count (all )?(the )?(people|persons|humans)|is (there )?any(one|body) (here|there|in (the )?(room|view|frame)))/.test(
      q,
    )
  ) {
    const n = peopleCount(state)
    return {
      reply: n
        ? `I can detect ${phrase('person', n)} in the current camera view.`
        : "I don't see anyone in the camera view.",
      actions: [],
    }
  }
  if (
    (m = q.match(
      /^(?:how many|count(?: all)?(?: the)?)\s+(.+?)(?:\s+(?:are there|can you see|do you see|in view|here))?$/,
    ))
  ) {
    if (/^(objects|things|items)$/.test(m[1])) {
      const n = state.objects.filter((o) => o.label !== 'person').length
      return {
        reply: n
          ? `I can count ${countWord(n)} object${n === 1 ? '' : 's'}: ${joinList(inventory(state, { skipPeople: true }))}.`
          : 'I see no objects.',
        actions: [],
      }
    }
    const label = resolveLabel(m[1], labels)
    const n = label === 'person' ? peopleCount(state) : state.objects.filter((o) => o.label === label).length
    return {
      reply: n ? `I can see ${phrase(friendly(label), n)}.` : `I don't see any ${plural(friendly(label), 2)}.`,
      actions: [],
    }
  }
  if ((m = q.match(/^where(?:'s| is| are)\s+(.+)$/)) || (m = q.match(/^(?:find|locate|show me)\s+(.+)$/))) {
    // small things the detector was never trained on: the vision model looks at the picture instead
    if (SMALL_THINGS.test(m[1]))
      return { reply: `Let me look closely for ${m[1]}.`, actions: [{ type: 'describe_detail' }] }
    const label = resolveLabel(m[1], labels)
    const found = state.objects.filter((o) => o.label === label)
    if (!found.length)
      return {
        reply: `I can't see ${label === 'person' ? 'anyone' : `a ${friendly(label)}`} in the current view.`,
        actions: [],
      }
    const locs = found.slice(0, 3).map((o) => where(o.box))
    return {
      reply:
        found.length === 1
          ? `The ${friendly(label)} is ${locs[0]}.`
          : `I see ${phrase(friendly(label), found.length)}: ${joinList(locs)}.`,
      actions: [{ type: 'track', id: found[0].id, silent: true }],
    }
  }
  if ((m = q.match(/^(?:is there|are there|do you see|can you see)\s+(?:a |an |any )?(.+)$/))) {
    const label = resolveLabel(m[1], labels)
    const found = label === 'person' ? peopleCount(state) : state.objects.filter((o) => o.label === label).length
    return {
      reply: found
        ? `Yes, I can see ${phrase(friendly(label), found)}.`
        : `No, I don't see ${label === 'person' ? 'anyone' : `any ${plural(friendly(label), 2)}`}.`,
      actions: [],
    }
  }
  if (
    /^(what (is|'s) (this|that)|what am i (holding|showing( you)?|pointing at)|identify (this|that|the object|it)|what object is (this|that))/.test(
      q,
    )
  ) {
    const hand = (state.hands || []).find((h) => h.gesture)
    const { obj, how } = targetObject(state)
    if (/showing/.test(q) && hand && (!obj || how === 'the most prominent object is'))
      return { reply: `You're showing me ${gestureName(hand.gesture)}.`, actions: [] }
    if (!obj)
      return {
        reply: hand
          ? `I see your hand showing ${gestureName(hand.gesture)}, but no object I recognise.`
          : "I can't make out an object. Hold it closer to the camera, or ask me to describe it in detail.",
        actions: [],
      }
    const conf = Math.round(obj.score * 100)
    const lead =
      how === 'the most prominent object is' ? 'This appears to be' : `${how[0].toUpperCase()}${how.slice(1)}`
    return {
      reply: `${lead} ${article(friendly(obj.label))} ${friendly(obj.label)} (${conf}% confident).`,
      actions: [{ type: 'track', id: obj.id, silent: true }],
    }
  }
  if (/^(what gesture|which gesture|what sign)/.test(q)) {
    const hand = (state.hands || []).find((h) => h.gesture)
    return {
      reply: hand ? `That's ${gestureName(hand.gesture)}.` : "I don't see a hand gesture right now.",
      actions: [],
    }
  }
  if (
    /^(what('s| is) happening|explain what('s| is) happening|what are (they|people|you) doing|what am i doing|describe the activity|what is going on)/.test(
      q,
    )
  ) {
    const a = activities(state)
    return { reply: a.length ? a.join(' ') : `Nothing is moving. ${describe(state)}`, actions: [] }
  }
  if (/^(where am i looking|am i looking at (you|the camera|the screen))/.test(q)) {
    const f = (state.faces || [])[0]
    return {
      reply: f
        ? `Your head is ${f.head} and you are ${f.gaze}.`
        : 'Turn on face tracking in the vision settings and I will follow your head and eyes.',
      actions: [],
    }
  }
  if (/^(what changed|anything new|what('s| is) new|any changes)/.test(q)) {
    const ev = (state.events || []).slice(-5).map((e) => e.text)
    return {
      reply: ev.length ? `Recently: ${ev.join(' ')}` : 'Nothing has changed since I started watching.',
      actions: [],
    }
  }
  if (/^(what('s| is) missing|check (my |the )?checklist)/.test(q)) {
    const list = state.checklist || []
    if (!list.length) return { reply: 'Your visual checklist is empty. Add items in the EYES settings.', actions: [] }
    const missing = list.filter((l) => !labels.includes(l))
    return {
      reply: missing.length
        ? `Missing from view: ${joinList(missing.map(friendly))}.`
        : 'Everything on your checklist is in view.',
      actions: [],
    }
  }
  return null
}

/** Compact scene context for the language model (text only; no pixels). */
export function contextText(state) {
  if (!state.live) return ''
  const lines = []
  const items = inventory(state)
  lines.push(`Visible: ${items.length ? joinList(items) : 'nothing recognised'}.`)
  for (const o of state.objects.slice(0, 12)) {
    lines.push(
      `- ${friendly(o.label)} #${o.id} ${where(o.box)}, ${Math.round(o.score * 100)}%${o.motion && o.motion !== 'still' ? `, ${o.motion}` : ''}${o.id === state.selectedId ? ' (selected/tracked)' : ''}`,
    )
  }
  const act = activities(state)
  if (act.length) lines.push(`Activity: ${act.join(' ')}`)
  const f = (state.faces || [])[0]
  if (f) lines.push(`Face: head ${f.head}, ${f.gaze}.`)
  if (f?.expression && state.faces.length === 1) lines.push(`Expression: ${f.expression}.`)
  if (state.ocr?.text) lines.push(`Text read by OCR: """${state.ocr.text.slice(0, 600)}"""`)
  if (state.qr?.text) lines.push(`QR code content: ${state.qr.text.slice(0, 200)}`)
  const ev = (state.events || []).slice(-4).map((e) => e.text)
  if (ev.length) lines.push(`Recent events: ${ev.join(' ')}`)
  return lines.join('\n').slice(0, 3800)
}
