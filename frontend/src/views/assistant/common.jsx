// Shared bits for the AI call assistant pages (prefix ca- in assistant.css).
import { Chip } from '../support/shared'

export const CATEGORY_TONE = {
  important: 'amber',
  business: 'blue',
  personal: 'violet',
  sales: 'cyan',
  promotional: '',
  delivery: 'blue',
  support: 'green',
  unknown: '',
  potential_spam: 'red',
}
export const CATEGORY_LABEL = {
  important: 'Important',
  business: 'Business',
  personal: 'Personal',
  sales: 'Sales',
  promotional: 'Promotional',
  delivery: 'Delivery',
  support: 'Support',
  unknown: 'Unknown',
  potential_spam: 'Potential spam',
}
export const OUTCOME_LABEL = {
  resolved: 'Resolved',
  human: 'Handed to a human',
  callback: 'Callback scheduled',
  opted_out: 'Opted out',
  unresolved: 'Unresolved',
  no_answer: 'No answer',
  failed: 'Failed',
  busy: 'Busy',
  ended: 'Ended',
  voicemail: 'Voicemail',
  rejected: 'Rejected by rule',
  forwarded: 'Forwarded',
  cancelled: 'Cancelled',
}
export const SENTIMENT_TONE = { positive: 'green', neutral: '', negative: 'red' }
export const LANG_NAME = {
  en: 'English',
  hi: 'Hindi',
  ta: 'Tamil',
  te: 'Telugu',
  mr: 'Marathi',
  bn: 'Bengali',
  as: 'Assamese',
  gu: 'Gujarati',
  kn: 'Kannada',
  ml: 'Malayalam',
  pa: 'Punjabi',
  ur: 'Urdu',
  es: 'Spanish',
  fr: 'French',
  de: 'German',
  ar: 'Arabic',
  pt: 'Portuguese',
}

export function CategoryChip({ value }) {
  if (!value) return null
  return <Chip tone={CATEGORY_TONE[value] || ''}>{CATEGORY_LABEL[value] || value}</Chip>
}

export function callerName(call) {
  return call?.customer?.name || call?.customer?.phone || 'Unknown caller'
}

export function fmtDate(iso) {
  if (!iso) return '—'
  return new Date(iso).toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' })
}
