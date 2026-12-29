(function (root) {
  'use strict';

  function createSoundPlayer(initialMuted = false) {
    let muted = Boolean(initialMuted);
    let ctx = null;

    function getContext() {
      if (muted || typeof window === 'undefined') {
        return null;
      }
      const AudioCtx = window.AudioContext || window.webkitAudioContext;
      if (!AudioCtx) {
        return null;
      }
      if (!ctx) {
        try {
          ctx = new AudioCtx();
        } catch (_) {
          return null;
        }
      }
      if (ctx.state === 'suspended') {
        ctx.resume().catch(() => {});
      }
      return ctx;
    }

    function playTone({ freq, endFreq, duration, type = 'sine', gain = 0.08, delay = 0 }) {
      const audio = getContext();
      if (!audio) {
        return;
      }

      const now = audio.currentTime + delay;
      const osc = audio.createOscillator();
      const amp = audio.createGain();

      osc.type = type;
      osc.frequency.setValueAtTime(freq, now);
      if (endFreq && endFreq !== freq) {
        osc.frequency.exponentialRampToValueAtTime(Math.max(20, endFreq), now + duration);
      }

      amp.gain.setValueAtTime(0.0001, now);
      amp.gain.linearRampToValueAtTime(gain, now + 0.012);
      amp.gain.exponentialRampToValueAtTime(0.0001, now + duration);

      osc.connect(amp);
      amp.connect(audio.destination);

      osc.start(now);
      osc.stop(now + duration + 0.02);
    }

    return {
      isMuted() {
        return muted;
      },
      setMuted(nextMuted) {
        muted = Boolean(nextMuted);
      },
      playEat() {
        playTone({ freq: 520, endFreq: 780, duration: 0.09, type: 'triangle', gain: 0.09 });
        playTone({ freq: 780, endFreq: 1040, duration: 0.08, type: 'sine', gain: 0.06, delay: 0.045 });
      },
      playGameOver() {
        playTone({ freq: 300, endFreq: 170, duration: 0.16, type: 'sawtooth', gain: 0.07 });
        playTone({ freq: 180, endFreq: 95, duration: 0.24, type: 'triangle', gain: 0.08, delay: 0.12 });
      },
      playWin() {
        const notes = [523.25, 659.25, 783.99, 1046.5];
        notes.forEach((freq, i) => {
          playTone({ freq, duration: 0.14, type: 'triangle', gain: 0.08, delay: i * 0.08 });
        });
      },
      playStart() {
        playTone({ freq: 440, endFreq: 554, duration: 0.06, type: 'sine', gain: 0.05 });
      },
    };
  }

  root.SnakeAudio = { createSoundPlayer };
})(typeof globalThis !== 'undefined' ? globalThis : this);
