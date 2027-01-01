import { fireEvent, render, screen } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { COMMANDS, Guide } from '../views/altron/Guide'
import { hideNumbers, pageVoice } from '../views/altron/pageVoice'
import { PAGES, SECTIONS, sectionFrom } from '../views/altron/sections'
import { stepsOf } from '../views/open-ultron/ultronSay'

let hit
let ctl
const page = (room = 'log') => (
  <div className="al">
    <div className={`al-room al-room-${room}`}>
      <button onClick={() => hit('refresh')}>Refresh</button>
      <button onClick={() => hit('clear')}>Clear</button>
      <button disabled onClick={() => hit('off')}>
        Sleeping
      </button>
      <ul>
        <li>
          <b>Files</b>
          <button onClick={() => hit('files')}>Change</button>
        </li>
        <li>
          <b>Network</b>
          <button onClick={() => hit('network')}>Change</button>
        </li>
      </ul>
      <div className="al-switch">
        <b>Greet me</b>
        <button role="switch" aria-checked="false" onClick={() => hit('greet')}>
          Off
        </button>
      </div>
      <input aria-label="Something to remember" onChange={(e) => hit(e.target.value)} />
      <input aria-label="App password" type="password" onChange={() => hit('secret')} />
    </div>
  </div>
)
const say = (t) => pageVoice(t, document.querySelector('.al'), ctl)

beforeEach(() => {
  hit = vi.fn()
  ctl = Object.fromEntries(
    ['ask', 'openUrl', 'room', 'mode', 'always', 'mute', 'newChat', 'recheck', 'guide'].map((k) => [k, vi.fn()]),
  )
  ctl.step = vi.fn(() => 'Files')
})
afterEach(hideNumbers)

describe('ALTRON pages by voice', () => {
  it('presses a button by its name and asks before a risky one', async () => {
    render(page())
    expect(say('press refresh').say).toMatch(/Refresh/)
    expect(hit).toHaveBeenLastCalledWith('refresh')
    expect(say('Altron, click the clear button').say).toMatch(/Yes or no/)
    expect(hit).not.toHaveBeenCalledWith('clear')
    await ctl.ask.mock.calls[0][1]() // the yes
    expect(hit).toHaveBeenLastCalledWith('clear')
    expect(say('press sleeping').say).toMatch(/cannot be pressed/) // a button that is switched off
    expect(hit).not.toHaveBeenCalledWith('off')
    expect(say('press enter')).toBeNull() // a key, for the PC
  })

  it('tells equal buttons apart by the words beside them, or by number', () => {
    render(page())
    say('press change network')
    expect(hit).toHaveBeenLastCalledWith('network')
    expect(say('press change').say).toMatch(/2 buttons fit/)
    say('one')
    expect(hit).toHaveBeenLastCalledWith('files')
    expect(document.querySelector('.al-nums')).toBeNull()
    expect(say('show numbers').say).toMatch(/number/)
    expect(say('number 90').ok).toBe(false)
    expect(say('seven times six')).toBeNull()
  })

  it('always asks on the security page', () => {
    render(page('security'))
    say('press change files')
    expect(hit).not.toHaveBeenCalled()
    expect(ctl.ask).toHaveBeenCalledOnce()
  })

  it('knows a switch by the word on it, and numbers the page before the menu', () => {
    render(
      <div className="al">
        <nav>
          <button onClick={() => hit('menu')}>Browser</button>
        </nav>
        <div className="al-room al-room-security">
          <button role="switch" aria-checked="true" aria-label="Browser" onClick={() => hit('block')}>
            Block
          </button>
        </div>
      </div>,
    )
    expect(say('press block browser').say).toMatch(/Press Block Browser\. Yes or no/)
    expect(hit).not.toHaveBeenCalled()
    say('show numbers')
    expect(say('number 1').say).toMatch(/Block Browser/)
    say('show numbers')
    say('number 2')
    expect(hit).toHaveBeenLastCalledWith('menu')
  })

  it('flips switches and fills boxes, but never a password', () => {
    render(page())
    expect(say('turn off greet me').say).toMatch(/already off/)
    say('turn on greet me')
    expect(hit).toHaveBeenLastCalledWith('greet')
    say('write Office opens at 9 in something to remember')
    expect(hit).toHaveBeenLastCalledWith('Office opens at 9')
    expect(say('type abcd in app password').ok).toBe(false)
    expect(hit).not.toHaveBeenCalledWith('secret')
    expect(say('turn on bluetooth')).toBeNull()
  })

  it('changes ALTRON itself and leaves other requests alone', () => {
    render(page())
    say('commander mode')
    expect(ctl.mode).toHaveBeenCalledWith('commander')
    say('always listen')
    expect(ctl.always).toHaveBeenCalledWith(true)
    say('stop listening')
    expect(ctl.always).toHaveBeenLastCalledWith(false)
    say('mute yourself')
    expect(ctl.mute).toHaveBeenCalledWith(true)
    say('connect my gmail')
    expect(ctl.room).toHaveBeenCalledWith('mail')
    say('what can I say?')
    expect(ctl.guide).toHaveBeenCalledWith(true)
    expect(say('next page').say).toBe('Files is open.')
    for (const q of ['volume 40', 'what is the weather', 'stop', 'open calculator', 'put the file in documents'])
      expect(say(q)).toBeNull()
  })

  it('offers only orders that are understood without the AI model, or are requests for it', () => {
    render(page())
    const forModel =
      /daily tasks|happening|remember that|work environment|speed up|do you see|close your eyes|learn my|temp files|theme|everything|browser|pdf/i
    const shownOnTheirPage = /^press /i
    for (const t of [...Object.values(PAGES).flatMap((p) => p.say), ...COMMANDS.flatMap(([, l]) => l)])
      expect([
        Boolean(say(t) || sectionFrom(t) || stepsOf(t) || forModel.test(t) || shownOnTheirPage.test(t)),
        t,
      ]).toEqual([true, t])
    for (const s of SECTIONS) expect(PAGES[s.id].say.length).toBeGreaterThan(0)
  })

  it('runs an example from the list and closes with Escape', () => {
    const [run, close] = [vi.fn(), vi.fn()]
    render(<Guide onRun={run} onClose={close} />)
    fireEvent.click(screen.getByRole('button', { name: 'Volume 40' }))
    expect(run).toHaveBeenCalledWith('Volume 40')
    fireEvent.keyDown(window, { key: 'Escape' })
    expect(close).toHaveBeenCalledTimes(2)
  })
})
