// Listening sensitivity for JARVIS's voice input. The browser's speech recogniser does its own audio processing, so
// these settings change what JARVIS does with what it hears (and the speech detector of the microphone check):
// - `vad`: how far above the measured background noise a sound must be to count as speech (adaptive noise floor)
// - `confirmBelow`: recogniser confidence below which JARVIS asks "did you say …?" instead of acting on a guess.
//   The more sensitive the setting, the more soft or unclear speech gets through, so the more often it confirms.
export const SENSITIVITY = {
  normal: { label: 'Normal', vad: 2.6, confirmBelow: 0.5, about: 'Everyday rooms. Ignores most background noise.' },
  high: { label: 'High', vad: 1.9, confirmBelow: 0.55, about: 'Soft voices or a distant microphone.' },
  ultra: {
    label: 'Pin-drop',
    vad: 1.35,
    confirmBelow: 0.6,
    about: 'Very quiet speech in a silent room. Picks up more noise, so it confirms unclear commands.',
  },
}
export const sensitivityOf = (prefs) => SENSITIVITY[prefs?.sensitivity] || SENSITIVITY.normal

/** Ask before acting when the recogniser reported a confidence (0 = not reported) below the setting's limit. */
export const unclear = (conf, prefs) => typeof conf === 'number' && conf > 0 && conf < sensitivityOf(prefs).confirmBelow

/** Microphone constraints for the chosen noise handling (browser-side noise suppression, echo cancellation, AGC). */
export const micConstraints = (prefs) => {
  const on = prefs?.noise_cancel !== false
  return { audio: { noiseSuppression: on, echoCancellation: on, autoGainControl: true } }
}

/**
 * Voice activity detection with an adaptive noise floor: the floor follows quiet sound slowly, so steady fans or
 * hum raise it, and only sound clearly above it counts as speech. Returns the next state.
 */
export function vadStep(state, level, factor) {
  const floor = state.floor == null ? level : level < state.floor ? level : state.floor * 0.98 + level * 0.02
  const speech = level > Math.max(floor * factor, 2)
  return { floor, speech }
}
