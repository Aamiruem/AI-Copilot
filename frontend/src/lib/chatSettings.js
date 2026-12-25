// AI Chat preferences, kept in this browser (nothing secret is stored here).
import { useEffect, useState } from 'react'

const KEY = 'copilot.chat.settings'
export const DEFAULTS = {
  mode: '', // default answer mode for a new chat
  style: 'balanced', // balanced | professional | friendly | technical | simple
  length: 'medium', // short | medium | detailed
  language: '', // '' = reply in the language I write in
  model: '', // '' = the server's default model
  useKnowledge: true,
  speakReplies: false,
  voice: '', // speechSynthesis voice name; '' = the browser default for the language
  rate: 1, // 0.6 – 1.6
  enterToSend: true,
  sidebar: true, // conversation sidebar open on wide screens
  trace: false, // live-trace panel open on wide screens
  transcriber: 'tiny', // on-device speech-to-text model: tiny (fast) | base (more accurate)
  // appearance of the chat page (the app-wide light / dark theme lives in lib/theme.js)
  accent: 'violet', // see CHAT_ACCENTS
  fontSize: 'md', // sm | md | lg
  density: 'comfortable', // comfortable | compact
  startingPoints: false, // starting-point cards on a new chat (off: a new chat shows only what is needed)
  detectObjects: true, // on-device object detection for attached photos
  micId: '', // microphone for recordings ('' = the system default)
}

/** Chat accent colours: [id, label, primary, secondary]. Violet + cyan is the AI Chat's own identity. */
export const CHAT_ACCENTS = [
  ['violet', 'Violet', '#7657ff', '#16c7d9'],
  ['cyan', 'Cyan', '#0ea5c6', '#7657ff'],
  ['blue', 'Blue', '#3b82f6', '#16c7d9'],
  ['emerald', 'Emerald', '#10b981', '#3b82f6'],
  ['amber', 'Amber', '#f59e0b', '#ef4444'],
  ['rose', 'Rose', '#f43f5e', '#a78bfa'],
]

export const LANGUAGES = [
  ['', 'Same as my message'],
  ['en', 'English'],
  ['hi', 'हिन्दी Hindi'],
  ['ur', 'اردو Urdu'],
  ['bn', 'বাংলা Bengali'],
  ['mr', 'मराठी Marathi'],
  ['ta', 'தமிழ் Tamil'],
  ['te', 'తెలుగు Telugu'],
  ['gu', 'ગુજરાતી Gujarati'],
  ['pa', 'ਪੰਜਾਬੀ Punjabi'],
  ['kn', 'ಕನ್ನಡ Kannada'],
  ['ml', 'മലയാളം Malayalam'],
  ['es', 'Español'],
  ['fr', 'Français'],
  ['de', 'Deutsch'],
  ['pt', 'Português'],
  ['it', 'Italiano'],
  ['ru', 'Русский'],
  ['ar', 'العربية Arabic'],
  ['zh', '中文 Chinese'],
  ['ja', '日本語 Japanese'],
  ['ko', '한국어 Korean'],
  ['tr', 'Türkçe'],
  ['id', 'Bahasa Indonesia'],
]

function load() {
  try {
    return { ...DEFAULTS, ...JSON.parse(localStorage.getItem(KEY) || '{}') }
  } catch {
    return { ...DEFAULTS }
  }
}

let current = load()
const listeners = new Set()

export function getChatSettings() {
  return current
}

export function setChatSettings(patch) {
  current = { ...current, ...patch }
  try {
    localStorage.setItem(KEY, JSON.stringify(current))
  } catch {
    /* private mode: settings last for this visit */
  }
  listeners.forEach((fn) => fn(current))
}

export function resetChatSettings() {
  current = { ...DEFAULTS }
  try {
    localStorage.removeItem(KEY)
  } catch {
    /* ignore */
  }
  listeners.forEach((fn) => fn(current))
}

export function useChatSettings() {
  const [value, setValue] = useState(current)
  useEffect(() => {
    listeners.add(setValue)
    return () => listeners.delete(setValue)
  }, [])
  return [value, setChatSettings]
}
