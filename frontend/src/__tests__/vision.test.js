import { describe, expect, it } from 'vitest'
import { AlertEngine } from '../lib/vision/alerts'
import { FaceMotion, analyzePose, readExpression } from '../lib/vision/body'
import { GestureEngine, classifyHand } from '../lib/vision/gestures'
import { answer, contextText, describe as describeScene, wantsLookup, where } from '../lib/vision/scene'
import { Tracker } from '../lib/vision/tracker'

// ------------------------------------------------------------ synthetic hands (display coordinates)
const MCP = { index: [0.47, 0.6], middle: [0.5, 0.58], ring: [0.53, 0.6], pinky: [0.56, 0.62] }
function hand({
  thumb = false,
  index = false,
  middle = false,
  ring = false,
  pinky = false,
  dir = 'up',
  dx = 0,
  dy = 0,
  flip = false,
} = {}) {
  const lm = Array.from({ length: 21 }, () => ({ x: 0, y: 0 }))
  const P = (i, x, y) => (lm[i] = { x, y })
  P(0, 0.5, 0.8)
  P(1, 0.44, 0.76)
  P(2, 0.4, 0.71)
  P(3, 0.37, 0.66)
  if (thumb) P(4, 0.31, 0.6)
  else P(4, 0.45, 0.66)
  const fingers = [
    ['index', 5, index],
    ['middle', 9, middle],
    ['ring', 13, ring],
    ['pinky', 17, pinky],
  ]
  for (const [name, base, ext] of fingers) {
    const [mx, my] = MCP[name]
    P(base, mx, my)
    const v = dir === 'right' && name === 'index' ? [1, 0] : dir === 'left' && name === 'index' ? [-1, 0] : [0, -1]
    if (ext) {
      P(base + 1, mx + v[0] * 0.08, my + v[1] * 0.08)
      P(base + 2, mx + v[0] * 0.12, my + v[1] * 0.12)
      P(base + 3, mx + v[0] * 0.16, my + v[1] * 0.16)
    } else {
      P(base + 1, mx, my - 0.06)
      P(base + 2, mx + 0.005, my - 0.02)
      P(base + 3, mx + 0.005, my + 0.02)
    }
  }
  return lm.map((p) => ({ x: p.x + dx, y: (flip ? 1.4 - p.y : p.y) + dy }))
}
const OPEN = { thumb: true, index: true, middle: true, ring: true, pinky: true }

describe('static hand gestures (geometry)', () => {
  it.each([
    [OPEN, 'open_palm'],
    [{}, 'fist'],
    [{ index: true, middle: true }, 'victory'],
    [{ index: true, middle: true, ring: true }, 'three_fingers'],
    [{ index: true, middle: true, ring: true, pinky: true }, 'four_fingers'],
    [{ index: true }, 'point_up'],
    [{ index: true, dir: 'right' }, 'point_right'],
    [{ index: true, dir: 'left' }, 'point_left'],
    [{ thumb: true, index: true, pinky: true }, 'i_love_you'],
    [{ thumb: true }, 'thumbs_up'],
  ])('%o -> %s', (f, g) => {
    expect(classifyHand(hand(f)).gesture).toBe(g)
  })
  it('thumb pointing down is thumbs down', () => {
    expect(classifyHand(hand({ thumb: true, flip: true })).gesture).toBe('thumbs_down')
  })
  it("prefers MediaPipe's trained classifier when it is confident", () => {
    const r = classifyHand(hand({}), { categoryName: 'Thumb_Up', score: 0.9 })
    expect(r).toMatchObject({ gesture: 'thumbs_up', source: 'model', score: 0.9 })
  })
})

function run(engine, frames) {
  const fired = []
  frames.forEach(({ t, lm, raised }) => {
    const hands = lm ? [{ key: 'h', lm, static: classifyHand(lm) }] : []
    for (const e of engine.feed(t, hands, raised !== undefined ? { raised } : {})) fired.push(e.gesture)
  })
  return fired
}
const steady = (f, from, to, step = 33) => {
  const out = []
  for (let t = from; t <= to; t += step) out.push({ t, lm: hand(f), raised: 0 })
  return out
}

describe('gesture engine: hold, cooldown, release, dynamic gestures', () => {
  it('fires a static gesture only after it is held, once per hold', () => {
    const e = new GestureEngine({ holdMs: 600, cooldownMs: 1500 })
    expect(run(e, steady(OPEN, 0, 500))).toEqual([])
    expect(run(e, steady(OPEN, 533, 3000))).toEqual(['open_palm'])
  })
  it('re-arms after the hand changes and the cooldown passes', () => {
    const e = new GestureEngine({ holdMs: 400, cooldownMs: 1000 })
    const fired = run(e, [...steady(OPEN, 0, 600), ...steady({}, 633, 1400), ...steady(OPEN, 1433, 2400)])
    expect(fired).toEqual(['open_palm', 'fist', 'open_palm'])
  })
  it('ignores gestures held while the hand is moving (accidental activation)', () => {
    const e = new GestureEngine({ holdMs: 400 })
    const frames = []
    for (let i = 0; i < 30; i++)
      frames.push({ t: i * 33, lm: hand({ ...OPEN, dx: Math.sin(i / 2) * 0.25 }), raised: 0 })
    expect(run(e, frames)).not.toContain('open_palm')
  })
  it('detects a swipe right and a wave', () => {
    const e = new GestureEngine()
    const swipe = []
    for (let i = 0; i <= 10; i++) swipe.push({ t: i * 33, lm: hand({ ...OPEN, dx: -0.3 + i * 0.06 }), raised: 0 })
    expect(run(e, swipe)).toContain('swipe_right')
    const e2 = new GestureEngine()
    const wave = []
    for (let i = 0; i < 40; i++)
      wave.push({ t: i * 33, lm: hand({ ...OPEN, dx: Math.floor(i / 5) % 2 ? 0.07 : -0.07 }), raised: 0 })
    expect(run(e2, wave)).toContain('wave')
  })
  it('a quick open-close-open toggles', () => {
    const e = new GestureEngine({ holdMs: 2000 })
    const f = [...steady(OPEN, 0, 200), ...steady({}, 233, 500), ...steady(OPEN, 533, 700)]
    expect(run(e, f)).toContain('open_close')
  })
  it('hand raised and both hands raised need to be held', () => {
    const e = new GestureEngine({ holdMs: 500 })
    const one = []
    for (let t = 0; t <= 700; t += 50) one.push({ t, raised: 1 })
    expect(run(e, one)).toEqual(['hand_raised'])
    const both = []
    for (let t = 800; t <= 1500; t += 50) both.push({ t, raised: 2 })
    expect(run(e, both)).toEqual(['both_hands_raised'])
  })
  it('a hand held raised with a visible hand fires once, not every cooldown', () => {
    // regression: the per-hand release loop used to re-arm hand_raised on every frame a hand was visible
    const e = new GestureEngine({ holdMs: 500, cooldownMs: 1000 })
    const f = []
    for (let t = 0; t <= 6000; t += 50) f.push({ t, lm: hand(OPEN), raised: 1 })
    expect(run(e, f).filter((g) => g === 'hand_raised')).toEqual(['hand_raised'])
  })
  it('a second hand does not re-arm the gesture the first hand is still holding', () => {
    const e = new GestureEngine({ holdMs: 400, cooldownMs: 800 })
    const fired = []
    for (let t = 0; t <= 5000; t += 50) {
      const hands = [
        { key: 'a', lm: hand(OPEN), static: classifyHand(hand(OPEN)) },
        { key: 'b', lm: hand({}), static: classifyHand(hand({})) },
      ]
      for (const ev of e.feed(t, hands, { raised: 0 })) fired.push(ev.gesture)
    }
    expect(fired.filter((g) => g === 'open_palm')).toEqual(['open_palm'])
  })
})

// ------------------------------------------------------------ tracker
describe('object tracker', () => {
  it('confirms after 3 hits, keeps the id while moving, reports leave after the grace period', () => {
    const tr = new Tracker({ maxMissing: 3 })
    let events = []
    let ids = new Set()
    for (let i = 0; i < 10; i++) {
      const r = tr.update([{ label: 'cup', score: 0.8, box: { x: 0.1 + i * 0.03, y: 0.4, w: 0.1, h: 0.1 } }], i * 100)
      events.push(...r.events.map((e) => e.type))
      r.tracks.forEach((t) => ids.add(t.id))
    }
    expect(events).toEqual(['enter'])
    expect(ids.size).toBe(1)
    expect(tr.tracks[0].motion).toBe('moving right')
    for (let i = 10; i < 15; i++) events.push(...tr.update([], i * 100).events.map((e) => e.type))
    expect(events).toEqual(['enter', 'leave'])
  })
  it('keeps two objects of the same class apart', () => {
    const tr = new Tracker({ minHits: 1 })
    for (let i = 0; i < 5; i++)
      tr.update(
        [
          { label: 'person', score: 0.9, box: { x: 0.1, y: 0.2, w: 0.2, h: 0.6 } },
          { label: 'person', score: 0.9, box: { x: 0.6, y: 0.2, w: 0.2, h: 0.6 } },
        ],
        i * 100,
      )
    expect(tr.tracks.map((t) => t.id)).toEqual([1, 2])
  })
})

// ------------------------------------------------------------ pose
describe('pose analysis', () => {
  const body = (overrides) => {
    const lm = Array.from({ length: 33 }, () => ({ x: 0.5, y: 0.5, visibility: 0.1 }))
    const set = (i, x, y) => (lm[i] = { x, y, visibility: 0.99 })
    set(0, 0.5, 0.15)
    set(11, 0.4, 0.3)
    set(12, 0.6, 0.3)
    set(13, 0.37, 0.42)
    set(14, 0.63, 0.42)
    set(15, 0.36, 0.52)
    set(16, 0.64, 0.52)
    set(23, 0.43, 0.6)
    set(24, 0.57, 0.6)
    set(25, 0.43, 0.78)
    set(26, 0.57, 0.78)
    set(27, 0.43, 0.95)
    set(28, 0.57, 0.95)
    for (const [i, x, y] of overrides || []) set(i, x, y)
    return lm
  }
  it('standing, sitting and raised hands', () => {
    expect(analyzePose(body()).posture).toBe('standing')
    expect(
      analyzePose(
        body([
          [25, 0.3, 0.62],
          [26, 0.7, 0.62],
          [27, 0.3, 0.8],
          [28, 0.7, 0.8],
        ]),
      ).posture,
    ).toBe('sitting')
    const up = analyzePose(
      body([
        [15, 0.36, 0.1],
        [16, 0.64, 0.1],
      ]),
    )
    expect(up.raised).toBe(2)
    expect(up.activities).toContain('both hands raised')
    expect(up.facing).toBe('facing the camera')
  })
})

// ------------------------------------------------------------ scene understanding
const scene = {
  live: true,
  objects: [
    { id: 1, label: 'laptop', score: 0.91, box: { x: 0.35, y: 0.4, w: 0.3, h: 0.3 }, motion: 'still' },
    { id: 2, label: 'cell phone', score: 0.8, box: { x: 0.8, y: 0.65, w: 0.08, h: 0.1 }, motion: 'still' },
    { id: 3, label: 'person', score: 0.95, box: { x: 0.05, y: 0.1, w: 0.3, h: 0.8 }, motion: 'still' },
    { id: 4, label: 'person', score: 0.9, box: { x: 0.6, y: 0.1, w: 0.3, h: 0.8 }, motion: 'still' },
    { id: 5, label: 'cup', score: 0.7, box: { x: 0.1, y: 0.7, w: 0.05, h: 0.08 }, motion: 'moving right' },
  ],
  hands: [],
  poses: [],
  events: [{ t: 1, text: 'Cup appeared.' }],
  checklist: ['laptop', 'keyboard'],
}

describe('visual question answering', () => {
  it('describes the scene with counts and positions', () => {
    const s = describeScene(scene)
    expect(s).toMatch(/^I can see two people, a laptop, a mobile phone and a cup\./)
    expect(s).toMatch(/the laptop is in the centre, the mobile phone is in the bottom right/i)
  })
  it.each([
    ['Jarvis, what can you see?', /I can see two people/],
    ['count all the people', /two people in the current camera view/],
    ['how many phones', /a mobile phone/],
    ['where is my mobile?', /mobile phone is in the bottom right/],
    ['is there a dog?', /No, I don't see any dogs/],
    ['what is missing', /Missing from view: keyboard/],
    ['what changed', /Cup appeared/],
  ])('%s', (q, re) => {
    expect(answer(q, scene).reply).toMatch(re)
  })
  it('identifies the object being pointed at', () => {
    const s = { ...scene, pointing: { x: 0.7, y: 0.55, dx: 1, dy: 1 } }
    const r = answer('what is this', s)
    expect(r.reply).toMatch(/pointing at a mobile phone/)
    expect(r.actions[0]).toMatchObject({ type: 'track', id: 2 })
  })
  it('asks for OCR, QR, detail and tracking as actions', () => {
    expect(answer('read this', scene).actions[0].type).toBe('ocr')
    expect(answer('scan the qr code', scene).actions[0].type).toBe('qr')
    expect(answer('describe this in detail', scene).actions[0].type).toBe('describe_detail')
    expect(answer('track the laptop', scene).actions[0]).toMatchObject({ type: 'track', id: 1 })
    expect(answer('follow my hand', scene).actions[0]).toMatchObject({ type: 'track', id: 'hand' })
  })
  it('leaves non-visual questions to the language model, with scene context', () => {
    expect(answer('write me a poem about rain', scene)).toBeNull()
    const ctx = contextText(scene)
    expect(ctx).toContain('Visible: two people')
    expect(ctx).toContain('mobile phone #2 in the bottom right')
  })
  it('positions', () => {
    expect(where({ x: 0, y: 0, w: 0.1, h: 0.1 })).toBe('in the top left')
    expect(where({ x: 0.4, y: 0.4, w: 0.6, h: 0.6 })).toContain('close to the camera')
  })
})

// ------------------------------------------------------------ alerts
describe('visual alerts', () => {
  it('person enters, checklist missing after 5 s, debounced camera blocked', () => {
    const a = new AlertEngine(8000)
    const rules = [
      { id: 'p', type: 'person_enter', enabled: true },
      { id: 'c', type: 'checklist_missing', enabled: true },
      { id: 'b', type: 'camera_blocked', enabled: true },
    ]
    const person = { label: 'person', box: { x: 0.4, y: 0.2, w: 0.2, h: 0.5 } }
    let out = a.check({
      t: 0,
      rules,
      events: [{ type: 'enter', track: person }],
      checklist: ['laptop'],
      camera: 'blocked',
    })
    expect(out.map((x) => x.rule.id)).toEqual(['p', 'b'])
    out = a.check({ t: 6000, rules, checklist: ['laptop'], camera: 'blocked' })
    expect(out.map((x) => x.text)).toEqual(['Your laptop is missing from view.'])
    out = a.check({ t: 9000, rules, checklist: ['laptop'], camera: 'blocked' })
    expect(out.map((x) => x.rule.id)).toEqual(['b'])
  })
})

// ------------------------------------------------------------ expression, look-up, small things
describe('expression', () => {
  const pair = (k, v) => ({ [`${k}Left`]: v, [`${k}Right`]: v })
  it.each([
    [pair('mouthSmile', 0.7), 'smiling'],
    [{ jawOpen: 0.5, browInnerUp: 0.6 }, 'surprised'],
    [pair('mouthFrown', 0.4), 'sad'],
    [pair('browDown', 0.6), 'tense'],
    [{ jawOpen: 0.1 }, 'neutral'],
    [{}, null],
  ])('reads %o as %s', (scores, want) => expect(readExpression(scores)).toBe(want))

  it('ignores a flicker of a single frame', () => {
    const m = new FaceMotion()
    const f = (expression) => ({ yaw: 0, pitch: 0.4, eyesClosed: false, expression })
    for (let i = 0; i < 5; i++) m.feed(i * 100, f('smiling'))
    expect(m.feed(600, f('tense')).expression).toBe('smiling')
    expect(m.feed(5000, f('tense')).expression).toBe('tense')
  })

  it('answers from one face only, and never claims to know the feeling', () => {
    const one = { ...scene, faces: [{ head: 'facing forward', gaze: 'looking at the camera', expression: 'sad' }] }
    for (const q of [
      'how do I look?',
      'Jarvis, read my expression',
      "what's my mood",
      'can you see my mood',
      'am I smiling',
    ])
      expect(answer(q, one).reply).toMatch(/a little sad.*not how you really feel/)
    expect(answer('how do I look', { ...scene, faces: [...one.faces, ...one.faces] }).reply).toMatch(
      /more than one face/,
    )
    expect(answer('how do I look', scene).actions).toEqual([{ type: 'face' }])
    expect(contextText(one)).toContain('Expression: sad.')
    expect(contextText({ ...one, faces: [...one.faces, ...one.faces] })).not.toContain('Expression')
  })
})

describe('looking things up', () => {
  it.each([
    'look this up',
    'search for this online',
    'find this object on the internet',
    'how do I fix this?',
    'where can I buy this',
    'how much does this cost',
    'what is this and how does it work',
    'find a solution for this problem',
  ])('%s', (q) => expect(answer(q, scene).actions).toEqual([{ type: 'lookup' }]))

  it.each(['what is this?', 'how do I fix my marriage', 'search for flights', 'find a solution for climate change'])(
    'leaves alone: %s',
    (q) => expect(wantsLookup(q)).toBe(false),
  )

  it('looks closely for small things the detector does not know', () => {
    expect(answer('where are my keys', scene).actions).toEqual([{ type: 'describe_detail' }])
    expect(answer('find my glasses', scene).actions).toEqual([{ type: 'describe_detail' }])
  })
})
