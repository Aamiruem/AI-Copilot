import { describe, expect, it } from 'vitest'
import { dayNamed, dayWords, parseWhen, timeWords } from '../views/jarvis/when'

const NOW = new Date('2026-12-31T22:10:20') // a Thursday, late in the evening
const at = (text, opts) => {
  const { title, from, day, time } = parseWhen(text, NOW, opts)
  return [title, from, day, time]
}

describe('the day and time in a sentence', () => {
  it.each([
    ['call Ravi tomorrow at 5 pm', 'Call Ravi', '', '2027-01-01', '17:00'],
    ['to pay rent on 5 January', 'Pay rent', '', '2027-01-05', ''],
    ['pay rent on the 5th', 'Pay rent', '', '2027-01-05', ''],
    ['Goa trip from 5 to 8 January', 'Goa trip', '2027-01-05', '2027-01-08', ''],
    ['Goa trip from 30 January to 2 February', 'Goa trip', '2027-01-30', '2027-02-02', ''],
    ['exam 28th to 3rd march', 'Exam', '2027-02-28', '2027-03-03', ''],
    ['build the site from monday to friday', 'Build the site', '2027-01-04', '2027-01-08', ''],
    ['paint the room for three days', 'Paint the room', '2026-12-31', '2027-01-02', ''],
    ['paint the room on 4 January for 3 days', 'Paint the room', '2027-01-04', '2027-01-06', ''],
    ['meet Sam on Friday at 11:30', 'Meet Sam', '', '2027-01-01', '11:30'],
    ['meet Sam next thursday', 'Meet Sam', '', '2027-01-07', ''],
    ['drink water at 11 pm', 'Drink water', '', '2026-12-31', '23:00'],
    ['drink water at 9 pm', 'Drink water', '', '2027-01-01', '21:00'],
    ['call mom in 20 minutes', 'Call mom', '', '2026-12-31', '22:31'],
    ['call mom in 2 hours', 'Call mom', '', '2027-01-01', '00:11'],
    ['renew the licence in 2 weeks', 'Renew the licence', '', '2027-01-14', ''],
    ['party on February 29', 'Party', '', '2028-02-29', ''],
    ['buy 2 kg rice', 'Buy 2 kg rice', '', '', ''],
    ['read chapter 5', 'Read chapter 5', '', '', ''],
    ['may the plan work', 'May the plan work', '', '', ''],
  ])('%s', (text, title, from, day, time) => {
    expect(at(text)).toEqual([title, from, day, time])
  })

  it('a bare hour is the next one that makes sense', () => {
    expect(at('call Sam at 5')[3]).toBe('17:00')
    expect(at('call Sam tomorrow at 9')[3]).toBe('09:00')
    expect(at('for 6', { early: true }).slice(2)).toEqual(['', ''])
    expect(at('at 6', { early: true }).slice(2)).toEqual(['2027-01-01', '06:00'])
  })

  it('says when a date or a time does not exist', () => {
    expect(parseWhen('pay on 31 February 2027', NOW).wrong).toMatch(/31 February/)
    expect(parseWhen('pay at 14 pm', NOW).wrong).toBeTruthy()
  })

  it('reads the priority and "every day"', () => {
    expect(parseWhen('send the bill tomorrow high priority', NOW)).toMatchObject({
      title: 'Send the bill',
      priority: 'high',
    })
    expect(parseWhen('drink water every day', NOW)).toMatchObject({ title: 'Drink water', daily: true })
  })

  it('names days and times', () => {
    expect(dayNamed('friday', '2026-12-31')).toBe('2027-01-01')
    expect(dayNamed('next friday', '2026-12-31')).toBe('2027-01-08')
    expect(dayNamed('my birthday', '2026-12-31')).toBe(null)
    expect(dayWords('2027-01-05', '2026-12-31')).toBe('Tuesday 5 January')
    expect([timeWords('00:05'), timeWords('17:00'), timeWords('12:30')]).toEqual(['12:05 am', '5 pm', '12:30 pm'])
  })
})
