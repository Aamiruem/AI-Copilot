// "Clean layout": the shell shows only what you use (pinned and recent pages, quiet top bar, no explainer cards).
// On by default; the theme menu switches it, and every part of the shell follows the same remembered choice.
import { useEffect, useState } from 'react'

const KEY = 'copilot.layout.clean'
const listeners = new Set()

export function getClean() {
  try {
    return localStorage.getItem(KEY) !== '0'
  } catch {
    return true
  }
}

export function setClean(value) {
  try {
    localStorage.setItem(KEY, value ? '1' : '0')
  } catch {
    /* storage blocked: the choice lasts for this visit */
  }
  listeners.forEach((fn) => fn(Boolean(value)))
}

export function onCleanChange(fn) {
  listeners.add(fn)
  return () => listeners.delete(fn)
}

export function useClean() {
  const [clean, set] = useState(getClean)
  useEffect(() => onCleanChange(set), [])
  return clean
}

export function readJSON(key, fallback) {
  try {
    const value = JSON.parse(localStorage.getItem(key))
    return value ?? fallback
  } catch {
    return fallback
  }
}

export function saveJSON(key, value) {
  try {
    localStorage.setItem(key, JSON.stringify(value))
  } catch {
    /* storage full or blocked: keep it for this visit only */
  }
}
