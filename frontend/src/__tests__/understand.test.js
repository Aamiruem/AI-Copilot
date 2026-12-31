import { describe, expect, it } from 'vitest'
import { deckCommand } from '../views/jarvis/deckVoice'
import { choose, nextIdeas, tidy, understand, unfinished, whatElse } from '../views/jarvis/understand'

const hear = (t, o) => understand([].concat(t), o)

describe('what JARVIS makes of the words it heard', () => {
  it('tidies speech without touching the user’s own text', () => {
    for (const [said, meant] of [
      ['um can you please open you tube', 'open YouTube'],
      ['open open crome please', 'open Chrome'],
      ['open Gmail no wait YouTube', 'open YouTube'],
      ['play jazz, sorry, open Spotify', 'open Spotify'],
      ['type um hello hello no wait goodbye', 'type um hello hello no wait goodbye'],
      ['remind me to call Sam, sorry, Tom', 'remind me to call Sam, sorry, Tom'],
      ['can you see me', 'can you see me'],
    ])
      expect(tidy(said)).toBe(meant)
  })

  it('takes the guess that makes sense, and keeps the first one otherwise', () => {
    expect(choose(['hoping you tube', 'open you tube']).text).toBe('open YouTube')
    expect(choose(['open Chrome', 'open crow']).text).toBe('open Chrome')
    expect(choose(['blue sky today', 'blue ski today']).text).toBe('blue sky today')
    expect(choose(['hey Jarvis, open YouTube'])).toEqual({ text: 'open YouTube', named: true })
    expect(choose(['open YouTube Jarvis'])).toEqual({ text: 'open YouTube', named: true })
  })

  it('acts on requests and leaves the room’s own talk alone', () => {
    for (const t of ['open youtube', 'what is the time', 'youtube kholo', 'समय क्या हुआ है', 'thank you', 'weather'])
      expect(hear(t).do, t).toBe('run')
    for (const t of ['he said it was fine yesterday', 'and then they went home', 'hmm', 'okay'])
      expect(hear(t).do, t).toBe('ignore')
    expect(hear('Jarvis he said it was fine').do).toBe('run') // the name makes it certain
    expect(hear('he said it was fine', { direct: true }).do).toBe('run')
    expect(hear('the second one', { talking: true }).do).toBe('run') // an answer in a conversation
    expect(hear('the second one', { talking: true, noisy: true }).do).toBe('ignore')
    expect(hear('okay', { asked: true }).do).toBe('run')
    expect(hear('hey Jarvis').do).toBe('name')
  })

  it('waits for the rest of a sentence that was cut in two', () => {
    expect(hear('remind me to')).toEqual({ do: 'wait', text: 'remind me to' })
    expect(hear('call the bank at five', { half: 'remind me to' }).text).toBe('remind me to call the bank at five')
    expect(hear('play jazz', { half: 'open' }).text).toBe('play jazz')
    expect(hear('milk and bread', { half: 'remind me about' })).toEqual({
      do: 'run',
      text: 'remind me about milk and bread',
    })
    expect(hear('YouTube', { half: 'open' }).text).toBe('open YouTube')
    expect(hear('stop', { half: 'open' }).text).toBe('stop')
    expect(unfinished('open YouTube')).toBe(false)
    expect(unfinished('what is this for')).toBe(false)
    expect(whatElse('open the')).toBe('Open what?')
  })

  it('only suggests things that are requests', () => {
    for (const q of ['', 'open youtube', 'weather', 'is my pc slow', 'my files', 'scroll', 'remind me', 'hi'])
      for (const idea of nextIdeas({ q, r: { reply: 'x' } })) expect(hear(idea).do, idea).toBe('run')
  })

  it('knows the orders for the voice itself', () => {
    expect(deckCommand('go to sleep')).toEqual({ do: 'doze', value: true })
    expect(deckCommand('wake up')).toEqual({ do: 'doze', value: false })
    expect(deckCommand('say that again')).toEqual({ do: 'repeat' })
    expect(deckCommand('speak slower')).toEqual({ do: 'pace', value: { rate: -10 } })
    expect(deckCommand('speak louder')).toEqual({ do: 'pace', value: { volume: 15 } })
    expect(deckCommand('mute yourself')).toEqual({ do: 'speak', value: false })
    expect(deckCommand('listen in hindi')).toEqual({ do: 'hear', value: 'hi-IN' })
    expect(deckCommand('clear the transcript')).toEqual({ do: 'clear' })
    expect(deckCommand('that was for you')).toEqual({ do: 'forme' })
  })
})
