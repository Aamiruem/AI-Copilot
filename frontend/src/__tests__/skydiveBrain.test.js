import { describe, expect, it } from 'vitest'
import { findFlow, JIWA_ENV, SPOKEN } from '../views/desktop/jiwaVoice'
import {
  asksAi,
  deskFacts,
  doSoon,
  mergeHealth,
  pageCommand,
  splitTasks,
  stripWake,
  understand,
  unfinished,
  yesNo,
} from '../views/skydive/skydiveBrain'

describe('several tasks in one sentence', () => {
  it.each([
    ['Open Chrome and tell me today’s top AI news', ['Open Chrome', 'tell me today’s top AI news']],
    ['open notepad, set volume to 40 and explain recursion', ['open notepad', 'set volume to 40', 'explain recursion']],
    ['chrome kholo aur aaj ki news batao', ['chrome kholo', 'aaj ki news batao']],
    ['take a screenshot; translate good morning to Hindi', ['take a screenshot', 'translate good morning to Hindi']],
  ])('splits: %s', (text, parts) => expect(splitTasks(text)).toEqual(parts))

  it.each([
    'Open notepad and type Hello from SkyDive',
    'notepad kholo aur hello likho',
    'open youtube and play arijit songs',
    'open chrome, notepad and calculator',
    'explain how to cook and make rice',
    'compare Qdrant and Milvus and tell me which is better',
    'Find a pasta recipe and send it to me',
    'open chrome then close notepad',
    'Tell me about salt and pepper',
    'Plan my day: tasks, meetings and a focus block',
    'fix this:\nopen a and close b',
  ])('keeps together: %s', (text) => expect(splitTasks(text)).toEqual([text]))
})

it('sends questions to the AI, and PC work to the PC first', () => {
  for (const t of ['explain recursion', 'what is AI', 'Write a poem', 'please summarize my notes'])
    expect(asksAi(t)).toBe(true)
  for (const t of ['open chrome', 'volume 80', 'wifi settings kholo', 'what time is it']) expect(asksAi(t)).toBe(false)
})

it('knows the commands for the page itself, and leaves the PC volume to the PC', () => {
  const env = { pages: { tasks: 'tasks' }, modes: [{ id: 'developer', label: 'Developer' }] }
  const doing = (t) => pageCommand(t, env)?.do
  expect(['Hey SkyDive, louder!', 'zor se bolo', 'very loud', 'speak louder please'].map(doing)).toEqual(
    Array(4).fill('louder'),
  )
  expect(['stop', 'chup karo', 'repeat that', 'voice off', 'stop everything', 'help'].map(doing)).toEqual([
    'hush',
    'hush',
    'repeat',
    'voiceOff',
    'stopAll',
    'help',
  ])
  expect(pageCommand('your volume 60', env)).toEqual({ do: 'volume', value: 60 })
  expect(pageCommand('open the tasks page', env)).toMatchObject({ do: 'page', value: 'tasks' })
  expect(pageCommand('developer mode', env)).toMatchObject({ do: 'mode', value: 'developer' })
  for (const t of [
    'volume 60',
    'open chrome',
    'open tasks',
    'stop the music',
    'dark mode',
    'help me write a letter',
    'loud music',
  ])
    expect(pageCommand(t, env)).toBeNull()
  expect(stripWake('Hey Sky Dive, open chrome')).toBe('open chrome')
})

it('listens carefully: takes the reading that makes sense and doubts an unclear action', () => {
  expect(understand(['open crome', 'open chrome', 'open home'], 0.7)).toMatchObject({ text: 'open chrome', sure: true })
  expect(understand(['open crome', 'open chrome'], 0.95).text).toBe('open crome') // heard clearly: leave it as said
  expect(understand(['delete the old report'], 0.5).sure).toBe(false)
  expect(understand(['why is the sky blue'], 0.5).sure).toBe(true) // a question changes nothing
  expect(understand(['send it to Ravi'], 1).sure).toBe(true) // the browser gave no confidence
  expect(['open chrome and', 'mail likho ki', 'open chrome'].map(unfinished)).toEqual([true, true, false])
  expect(['Yes.', 'haan', 'nahi', 'open chrome'].map(yesNo)).toEqual([true, true, false, null])
})

it('opens the tabs of the page by name', () => {
  const env = { tabs: { 'mission control': 'overview' }, pages: { tasks: 'tasks' } }
  for (const t of ['mission control', 'open mission control', 'mission control kholo'])
    expect(pageCommand(t, env)).toEqual({ do: 'tab', value: 'overview' })
  expect(pageCommand('explain mission control', env)).toBeNull()
})

it('shows the PC as connected when the page really reaches it', () => {
  const health = {
    ok: 1,
    total: 3,
    services: [
      { id: 'ai', ok: true },
      { id: 'desktop', ok: false, detail: 'off here' },
      { id: 'jiwa', ok: false, detail: 'on your PC only' },
    ],
  }
  const on = deskFacts({ access: { enabled: true }, jiwa: { installed: true, running: true, instant: true } })
  expect(mergeHealth(health, on)).toMatchObject({ ok: 3, services: [{}, { detail: 'this PC' }, { ok: true }] })
  const closed = deskFacts({ access: { enabled: true }, jiwa: { installed: true, running: false } })
  expect(mergeHealth(health, closed).ok).toBe(2)
  expect(mergeHealth(health, deskFacts({ access: { enabled: false } }))).toBe(health)
})

it('takes a Hinglish order that starts with “is” as work, and an English question as a question', () => {
  expect(asksAi('is form ko bhar do')).toBe(false)
  expect(asksAi('is file ka naam badlo')).toBe(false)
  expect(asksAi('is topic ke baare mein batao')).toBe(true)
  expect(asksAi('is Python hard to learn')).toBe(true)
})

describe('the Jiwa page by voice', () => {
  const doing = (t) => {
    const c = pageCommand(t, JIWA_ENV)
    return c && [c.do, c.value]
  }
  it.each([
    ['show activity', ['tab', 'history']],
    ['Open connections', ['tab', 'models']],
    ['tasks kholo', ['tab', 'tasks']],
    ['go to home', ['tab', 'home']],
    ['dark mode', ['theme', 'dark']],
    ['auto theme', ['theme', 'system']],
    ['hide the floating bar', ['bar', false]],
    ['close jiwa', ['act', 'close']],
    ['open jiwa settings', ['act', 'settings']],
    ['mic off', ['listen', 'push']],
    ['run the morning workflow', ['flow', 'morning']],
    ['study music workflow chalao', ['flow', 'study music']],
    ['clear activity', ['clear', undefined]],
  ])('%s', (text, what) => expect(doing(text)).toEqual(what))

  it('leaves the PC its own words', () => {
    for (const t of ['open settings', 'open chrome', 'volume 40', 'maximize', 'open voice recorder', 'close chrome'])
      expect(doing(t)).toBeNull()
    for (const t of SPOKEN[0][1]) expect(doing(t), t).not.toBeNull()
  })

  it('does only complete, harmless commands early', () => {
    for (const t of ['volume 40', 'mute', 'stop', 'show activity', 'dark mode', 'switch window'])
      expect(doSoon(t, JIWA_ENV), t).toBe(true)
    for (const t of [
      'open notepad',
      'volume 4',
      'lock the pc',
      'close chrome',
      'run the morning workflow',
      'clear',
      'paste',
    ])
      expect(doSoon(t, JIWA_ENV), t).toBe(false)
  })

  it('finds a workflow by name, never a guess between two', () => {
    const flows = [{ name: 'Morning setup' }, { name: 'Study music' }, { name: 'Study notes' }]
    expect(findFlow(flows, 'morning').name).toBe('Morning setup')
    expect(findFlow(flows, 'study')).toBeNull()
    expect(findFlow(flows, 'Study notes').name).toBe('Study notes')
  })
})
