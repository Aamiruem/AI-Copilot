import { describe, expect, it } from 'vitest'
import { looksLikeQuestion, matchPages, pageQuery, pageScore } from '../lib/pageMatch'

const pages = [
  { id: 'support-settings', label: 'Support settings', hint: 'Phone numbers and hours' },
  { id: 'settings', label: 'Settings', hint: 'Language, appearance and server connection' },
  { id: 'crm', label: 'UltraCRM', hint: 'WhatsApp inbox, leads, deals and tickets' },
  { id: 'knowledge', label: 'Knowledge Base', hint: 'Upload documents and ask them questions' },
  { id: 'jobs', label: 'Automation', hint: 'Workflows and background tasks' },
  { id: 'approvals', label: 'Approvals', hint: 'Risky actions waiting for you' },
]
const ids = (q) => matchPages(pages, q).map((p) => p.id)

describe('page search', () => {
  it('reads the page name out of a command, in English or Hinglish', () => {
    expect(pageQuery('Open the settings page')).toBe('settings')
    expect(pageQuery('take me to automation')).toBe('automation')
    expect(pageQuery('crm kholo')).toBe('crm')
    expect(ids('open settings')[0]).toBe('settings')
    expect(ids('crm kholo')[0]).toBe('crm')
  })

  it('forgives small typos and finds pages by what they do', () => {
    expect(ids('setings')[0]).toBe('settings')
    expect(ids('knowlege')[0]).toBe('knowledge')
    expect(ids('workflows')[0]).toBe('jobs')
    expect(ids('leads')[0]).toBe('crm')
    expect(ids('zzzz')).toEqual([])
  })

  it('ranks an exact name above a description match', () => {
    expect(pageScore(pages[5], 'approvals')).toBeGreaterThan(pageScore(pages[1], 'appearance'))
  })

  it('tells a question for the AI from a page name', () => {
    expect(looksLikeQuestion('how do I connect gemini?')).toBe(true)
    expect(looksLikeQuestion('kya mera koi task baki hai')).toBe(true)
    expect(looksLikeQuestion('settings')).toBe(false)
    expect(looksLikeQuestion('open crm')).toBe(false)
  })
})
