(function () {
  'use strict';

  const Engine = window.SnakeEngine;
  const Audio = window.SnakeAudio;

  const STORAGE_KEYS = {
    HIGH_SCORE: 'snake_arcade_high_score_v1',
    MUTED: 'snake_arcade_muted_v1',
    SPEED: 'snake_arcade_speed_v1',
    WALL_MODE: 'snake_arcade_wall_mode_v1',
  };

  function readStorage(key, fallback) {
    try {
      const value = window.localStorage.getItem(key);
      return value === null ? fallback : value;
    } catch (_) {
      return fallback;
    }
  }

  function writeStorage(key, value) {
    try {
      window.localStorage.setItem(key, String(value));
    } catch (_) {
      // Ignore storage quota or private-mode restrictions.
    }
  }

  const dom = {
    canvas: document.getElementById('game-canvas'),
    boardWrap: document.getElementById('board-wrap'),
    score: document.getElementById('score-value'),
    highScore: document.getElementById('high-score-value'),
    lengthValue: document.getElementById('length-value'),
    speedBadge: document.getElementById('speed-value'),
    overlay: document.getElementById('board-overlay'),
    overlayBadge: document.getElementById('overlay-badge'),
    overlayTitle: document.getElementById('overlay-title'),
    overlaySubtitle: document.getElementById('overlay-subtitle'),
    primaryActionBtn: document.getElementById('primary-action-btn'),
    pauseBtn: document.getElementById('pause-btn'),
    restartBtn: document.getElementById('restart-btn'),
    muteBtn: document.getElementById('mute-btn'),
    speedButtons: Array.from(document.querySelectorAll('[data-speed]')),
    wallButtons: Array.from(document.querySelectorAll('[data-wall]')),
    dpadButtons: Array.from(document.querySelectorAll('[data-dir]')),
  };

  const ctx = dom.canvas.getContext('2d');
  const savedMuted = readStorage(STORAGE_KEYS.MUTED, 'false') === 'true';
  const savedSpeed = readStorage(STORAGE_KEYS.SPEED, 'normal');
  const savedWallMode = readStorage(STORAGE_KEYS.WALL_MODE, Engine.WALL_MODES.CLASSIC);

  let highScore = Math.max(0, Number.parseInt(readStorage(STORAGE_KEYS.HIGH_SCORE, '0'), 10) || 0);
  let isNewHighScore = false;

  const sound = Audio.createSoundPlayer(savedMuted);

  let state = Engine.createInitialState({
    gridSize: 20,
    speed: savedSpeed,
    wallMode: savedWallMode,
  });

  let prevSnake = state.snake.map((p) => ({ ...p }));
  let lastFrameTime = performance.now();
  let accumulatorMs = 0;
  let canvasLogicalSize = 480;
  let touchStart = null;

  function resizeCanvas() {
    const rect = dom.boardWrap.getBoundingClientRect();
    const size = Math.max(240, Math.floor(Math.min(rect.width, rect.height)));
    const dpr = Math.min(window.devicePixelRatio || 1, 2);

    canvasLogicalSize = size;
    dom.canvas.width = Math.floor(size * dpr);
    dom.canvas.height = Math.floor(size * dpr);
    dom.canvas.style.width = `${size}px`;
    dom.canvas.style.height = `${size}px`;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  }

  function resetGame() {
    isNewHighScore = false;
    state = Engine.createInitialState({
      gridSize: state.gridSize,
      speed: state.speed,
      wallMode: state.wallMode,
    });
    prevSnake = state.snake.map((p) => ({ ...p }));
    accumulatorMs = 0;
    updateUI();
  }

  function handlePrimaryAction() {
    if (state.status === 'idle') {
      state = Engine.startGame(state);
      sound.playStart();
      updateUI();
      return;
    }
    if (state.status === 'paused') {
      state = Engine.togglePause(state);
      updateUI();
      return;
    }
    if (state.status === 'gameover' || state.status === 'won') {
      resetGame();
      state = Engine.startGame(state);
      sound.playStart();
      updateUI();
    }
  }

  function handleDirectionInput(dirName) {
    const wasIdle = state.status === 'idle';
    const nextState = Engine.queueDirection(state, dirName);
    if (nextState !== state) {
      state = nextState;
      if (wasIdle && state.status === 'running') {
        sound.playStart();
      }
      updateUI();
    }
  }

  function handlePauseToggle() {
    if (state.status === 'idle') {
      handlePrimaryAction();
      return;
    }
    const nextState = Engine.togglePause(state);
    if (nextState !== state) {
      state = nextState;
      updateUI();
    }
  }

  function handleMuteToggle() {
    const nextMuted = !sound.isMuted();
    sound.setMuted(nextMuted);
    writeStorage(STORAGE_KEYS.MUTED, nextMuted);
    updateUI();
  }

  function handleSpeedSelect(speedKey) {
    const nextState = Engine.setSpeed(state, speedKey);
    if (nextState !== state) {
      state = nextState;
      writeStorage(STORAGE_KEYS.SPEED, state.speed);
      updateUI();
    }
  }

  function handleWallSelect(wallMode) {
    const nextState = Engine.setWallMode(state, wallMode);
    if (nextState !== state) {
      state = nextState;
      writeStorage(STORAGE_KEYS.WALL_MODE, state.wallMode);
      updateUI();
    }
  }

  function updateUI() {
    dom.score.textContent = String(state.score);
    dom.highScore.textContent = String(highScore);
    dom.lengthValue.textContent = String(state.snake.length);

    const tickMs = Engine.getTickIntervalMs(state);
    const cellsPerSec = (1000 / tickMs).toFixed(1);
    dom.speedBadge.textContent = `${cellsPerSec}/s`;

    dom.pauseBtn.disabled = state.status === 'gameover' || state.status === 'won';
    dom.pauseBtn.textContent =
      state.status === 'paused' ? 'Resume' : state.status === 'running' ? 'Pause' : 'Start';

    dom.muteBtn.textContent = sound.isMuted() ? 'Sound: Off' : 'Sound: On';
    dom.muteBtn.setAttribute('aria-pressed', String(!sound.isMuted()));

    dom.speedButtons.forEach((btn) => {
      const active = btn.dataset.speed === state.speed;
      btn.classList.toggle('is-active', active);
      btn.setAttribute('aria-pressed', String(active));
    });

    dom.wallButtons.forEach((btn) => {
      const active = btn.dataset.wall === state.wallMode;
      btn.classList.toggle('is-active', active);
      btn.setAttribute('aria-pressed', String(active));
    });

    const showOverlay = state.status !== 'running';
    dom.overlay.classList.toggle('is-hidden', !showOverlay);

    if (state.status === 'idle') {
      dom.overlayBadge.textContent = 'Ready';
      dom.overlayBadge.className = 'overlay-badge';
      dom.overlayTitle.textContent = 'Snake';
      dom.overlaySubtitle.textContent = 'Press Arrow keys, WASD, or Start to play.';
      dom.primaryActionBtn.textContent = 'Start Game';
    } else if (state.status === 'paused') {
      dom.overlayBadge.textContent = 'Paused';
      dom.overlayBadge.className = 'overlay-badge is-paused';
      dom.overlayTitle.textContent = 'Game Paused';
      dom.overlaySubtitle.textContent = 'Press Space or Resume to keep going.';
      dom.primaryActionBtn.textContent = 'Resume';
    } else if (state.status === 'gameover') {
      dom.overlayBadge.textContent = isNewHighScore ? 'New High Score' : 'Game Over';
      dom.overlayBadge.className = isNewHighScore ? 'overlay-badge is-win' : 'overlay-badge is-gameover';
      dom.overlayTitle.textContent = isNewHighScore ? `New Record: ${state.score}` : 'Game Over';
      const reasonText =
        state.deathReason === 'wall' ? 'You hit the arena wall.' : 'You ran into yourself.';
      dom.overlaySubtitle.textContent = `${reasonText} Final score: ${state.score}.`;
      dom.primaryActionBtn.textContent = 'Play Again';
    } else if (state.status === 'won') {
      dom.overlayBadge.textContent = 'Perfect Clear';
      dom.overlayBadge.className = 'overlay-badge is-win';
      dom.overlayTitle.textContent = 'You Filled the Board!';
      dom.overlaySubtitle.textContent = `Incredible run! Final score: ${state.score}.`;
      dom.primaryActionBtn.textContent = 'Play Again';
    }
  }

  function getInterpolatedPoints(progress) {
    const curr = state.snake;
    const t = state.status === 'running' ? Math.max(0, Math.min(1, progress)) : 1;

    return curr.map((segment, index) => {
      let from = segment;
      if (prevSnake.length === curr.length) {
        from = prevSnake[index];
      } else if (curr.length === prevSnake.length + 1 && index === 0) {
        from = prevSnake[0];
      }

      const dx = segment.x - from.x;
      const dy = segment.y - from.y;
      if (Math.abs(dx) > 1 || Math.abs(dy) > 1) {
        return { x: segment.x, y: segment.y };
      }

      return {
        x: from.x + dx * t,
        y: from.y + dy * t,
      };
    });
  }

  function drawGrid(cellSize) {
    ctx.strokeStyle =
      state.wallMode === Engine.WALL_MODES.WRAP
        ? 'rgba(56, 189, 248, 0.08)'
        : 'rgba(148, 163, 184, 0.08)';
    ctx.lineWidth = 1;

    ctx.beginPath();
    for (let i = 1; i < state.gridSize; i += 1) {
      const pos = Math.round(i * cellSize) + 0.5;
      ctx.moveTo(pos, 0);
      ctx.lineTo(pos, canvasLogicalSize);
      ctx.moveTo(0, pos);
      ctx.lineTo(canvasLogicalSize, pos);
    }
    ctx.stroke();

    if (state.wallMode === Engine.WALL_MODES.WRAP) {
      ctx.save();
      ctx.strokeStyle = 'rgba(56, 189, 248, 0.35)';
      ctx.lineWidth = 3;
      ctx.setLineDash([8, 8]);
      ctx.strokeRect(1.5, 1.5, canvasLogicalSize - 3, canvasLogicalSize - 3);
      ctx.restore();
    }
  }

  function drawFood(cellSize, now) {
    if (!state.food) {
      return;
    }
    const cx = (state.food.x + 0.5) * cellSize;
    const cy = (state.food.y + 0.5) * cellSize;
    const pulse = 1 + Math.sin(now * 0.007) * 0.08;
    const radius = cellSize * 0.34 * pulse;

    const glow = ctx.createRadialGradient(cx, cy, radius * 0.2, cx, cy, cellSize * 0.72);
    glow.addColorStop(0, 'rgba(251, 113, 133, 0.45)');
    glow.addColorStop(1, 'rgba(251, 113, 133, 0)');
    ctx.fillStyle = glow;
    ctx.beginPath();
    ctx.arc(cx, cy, cellSize * 0.72, 0, Math.PI * 2);
    ctx.fill();

    const berry = ctx.createRadialGradient(
      cx - radius * 0.3,
      cy - radius * 0.3,
      radius * 0.12,
      cx,
      cy,
      radius
    );
    berry.addColorStop(0, '#fda4af');
    berry.addColorStop(0.55, '#f43f5e');
    berry.addColorStop(1, '#be123c');

    ctx.fillStyle = berry;
    ctx.beginPath();
    ctx.arc(cx, cy, radius, 0, Math.PI * 2);
    ctx.fill();

    // Small emerald leaf accent on top of the fruit.
    ctx.fillStyle = '#4ade80';
    ctx.beginPath();
    ctx.ellipse(
      cx + radius * 0.25,
      cy - radius * 0.85,
      radius * 0.32,
      radius * 0.16,
      -Math.PI / 5,
      0,
      Math.PI * 2
    );
    ctx.fill();
  }

  function drawSnake(cellSize, progress) {
    const points = getInterpolatedPoints(progress);
    if (points.length === 0) {
      return;
    }

    const centers = points.map((p) => ({
      x: (p.x + 0.5) * cellSize,
      y: (p.y + 0.5) * cellSize,
    }));

    const isDead = state.status === 'gameover';
    const bodyWidth = cellSize * 0.72;

    // Draw connected continuous runs; break paths across portal wraps.
    ctx.save();
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';
    ctx.lineWidth = bodyWidth;

    const gradient = ctx.createLinearGradient(
      centers[0].x,
      centers[0].y,
      centers[centers.length - 1].x,
      centers[centers.length - 1].y
    );
    if (isDead) {
      gradient.addColorStop(0, '#f87171');
      gradient.addColorStop(1, '#991b1b');
    } else {
      gradient.addColorStop(0, '#34d399');
      gradient.addColorStop(1, '#059669');
    }
    ctx.strokeStyle = gradient;

    ctx.beginPath();
    ctx.moveTo(centers[0].x, centers[0].y);
    for (let i = 1; i < centers.length; i += 1) {
      const prev = points[i - 1];
      const curr = points[i];
      const wrapped = Math.abs(curr.x - prev.x) > 1.5 || Math.abs(curr.y - prev.y) > 1.5;
      if (wrapped) {
        ctx.stroke();
        ctx.beginPath();
        ctx.moveTo(centers[i].x, centers[i].y);
      } else {
        ctx.lineTo(centers[i].x, centers[i].y);
      }
    }
    ctx.stroke();

    // Subtle dorsal scale highlights along segments.
    for (let i = 1; i < centers.length; i += 1) {
      const ratio = 1 - i / (centers.length + 1);
      ctx.fillStyle = isDead
        ? `rgba(254, 202, 202, ${0.12 * ratio})`
        : `rgba(167, 243, 208, ${0.22 * ratio})`;
      ctx.beginPath();
      ctx.arc(centers[i].x, centers[i].y, cellSize * 0.16 * (0.6 + 0.4 * ratio), 0, Math.PI * 2);
      ctx.fill();
    }

    // Draw distinct head cap + directional eyes.
    const head = centers[0];
    const dir = Engine.DIRECTIONS[state.direction];
    const headRadius = cellSize * 0.41;

    ctx.fillStyle = isDead ? '#ef4444' : '#6ee7b7';
    ctx.beginPath();
    ctx.arc(head.x, head.y, headRadius, 0, Math.PI * 2);
    ctx.fill();

    const perpX = -dir.y;
    const perpY = dir.x;
    const eyeForward = headRadius * 0.34;
    const eyeSpread = headRadius * 0.44;
    const eyeRadius = Math.max(2, cellSize * 0.11);

    const leftEye = {
      x: head.x + dir.x * eyeForward + perpX * eyeSpread,
      y: head.y + dir.y * eyeForward + perpY * eyeSpread,
    };
    const rightEye = {
      x: head.x + dir.x * eyeForward - perpX * eyeSpread,
      y: head.y + dir.y * eyeForward - perpY * eyeSpread,
    };

    if (isDead) {
      ctx.strokeStyle = '#0f172a';
      ctx.lineWidth = Math.max(1.5, cellSize * 0.08);
      [leftEye, rightEye].forEach((eye) => {
        const s = eyeRadius * 0.85;
        ctx.beginPath();
        ctx.moveTo(eye.x - s, eye.y - s);
        ctx.lineTo(eye.x + s, eye.y + s);
        ctx.moveTo(eye.x + s, eye.y - s);
        ctx.lineTo(eye.x - s, eye.y + s);
        ctx.stroke();
      });
    } else {
      ctx.fillStyle = '#ffffff';
      [leftEye, rightEye].forEach((eye) => {
        ctx.beginPath();
        ctx.arc(eye.x, eye.y, eyeRadius, 0, Math.PI * 2);
        ctx.fill();
      });

      ctx.fillStyle = '#0f172a';
      [leftEye, rightEye].forEach((eye) => {
        ctx.beginPath();
        ctx.arc(
          eye.x + dir.x * eyeRadius * 0.25,
          eye.y + dir.y * eyeRadius * 0.25,
          eyeRadius * 0.52,
          0,
          Math.PI * 2
        );
        ctx.fill();
      });
    }

    ctx.restore();
  }

  function render(now, progress) {
    ctx.clearRect(0, 0, canvasLogicalSize, canvasLogicalSize);

    const bg = ctx.createLinearGradient(0, 0, canvasLogicalSize, canvasLogicalSize);
    bg.addColorStop(0, '#0b1220');
    bg.addColorStop(1, '#111c30');
    ctx.fillStyle = bg;
    ctx.fillRect(0, 0, canvasLogicalSize, canvasLogicalSize);

    const cellSize = canvasLogicalSize / state.gridSize;
    drawGrid(cellSize);
    drawFood(cellSize, now);
    drawSnake(cellSize, progress);
  }

  function gameLoop(now) {
    const dt = Math.min(100, Math.max(0, now - lastFrameTime));
    lastFrameTime = now;

    if (state.status === 'running') {
      accumulatorMs += dt;
      while (state.status === 'running') {
        const tickMs = Engine.getTickIntervalMs(state);
        if (accumulatorMs < tickMs) {
          break;
        }
        accumulatorMs -= tickMs;
        prevSnake = state.snake.map((p) => ({ ...p }));
        const result = Engine.step(state);
        state = result.state;

        if (result.event === 'ate') {
          sound.playEat();
          if (state.score > highScore) {
            highScore = state.score;
            isNewHighScore = true;
            writeStorage(STORAGE_KEYS.HIGH_SCORE, highScore);
          }
          updateUI();
        } else if (result.event === 'gameover') {
          sound.playGameOver();
          accumulatorMs = 0;
          updateUI();
          break;
        } else if (result.event === 'won') {
          sound.playWin();
          if (state.score > highScore) {
            highScore = state.score;
            isNewHighScore = true;
            writeStorage(STORAGE_KEYS.HIGH_SCORE, highScore);
          }
          accumulatorMs = 0;
          updateUI();
          break;
        }
      }
    } else {
      accumulatorMs = 0;
    }

    const progress = state.status === 'running' ? accumulatorMs / Engine.getTickIntervalMs(state) : 1;
    render(now, progress);
    window.requestAnimationFrame(gameLoop);
  }

  const KEY_TO_DIR = {
    ArrowUp: 'UP',
    KeyW: 'UP',
    ArrowDown: 'DOWN',
    KeyS: 'DOWN',
    ArrowLeft: 'LEFT',
    KeyA: 'LEFT',
    ArrowRight: 'RIGHT',
    KeyD: 'RIGHT',
  };

  window.addEventListener('keydown', (event) => {
    const dir = KEY_TO_DIR[event.code];
    if (dir) {
      event.preventDefault();
      handleDirectionInput(dir);
      return;
    }

    if (event.code === 'Space') {
      event.preventDefault();
      if (state.status === 'gameover' || state.status === 'won') {
        handlePrimaryAction();
      } else {
        handlePauseToggle();
      }
      return;
    }

    if (event.code === 'Enter' && (state.status === 'idle' || state.status === 'gameover' || state.status === 'won')) {
      event.preventDefault();
      handlePrimaryAction();
      return;
    }

    if (event.code === 'KeyP') {
      event.preventDefault();
      handlePauseToggle();
      return;
    }

    if (event.code === 'KeyR') {
      event.preventDefault();
      resetGame();
      return;
    }

    if (event.code === 'KeyM') {
      event.preventDefault();
      handleMuteToggle();
    }
  });

  dom.canvas.addEventListener(
    'touchstart',
    (event) => {
      if (event.touches.length !== 1) {
        return;
      }
      const touch = event.touches[0];
      touchStart = { x: touch.clientX, y: touch.clientY };
    },
    { passive: true }
  );

  dom.canvas.addEventListener(
    'touchmove',
    (event) => {
      if (!touchStart || event.touches.length !== 1) {
        return;
      }
      const touch = event.touches[0];
      const dx = touch.clientX - touchStart.x;
      const dy = touch.clientY - touchStart.y;
      const threshold = 22;

      if (Math.abs(dx) < threshold && Math.abs(dy) < threshold) {
        return;
      }

      if (Math.abs(dx) > Math.abs(dy)) {
        handleDirectionInput(dx > 0 ? 'RIGHT' : 'LEFT');
      } else {
        handleDirectionInput(dy > 0 ? 'DOWN' : 'UP');
      }
      touchStart = { x: touch.clientX, y: touch.clientY };
    },
    { passive: true }
  );

  dom.canvas.addEventListener('touchend', () => {
    touchStart = null;
  });

  dom.primaryActionBtn.addEventListener('click', handlePrimaryAction);
  dom.pauseBtn.addEventListener('click', handlePauseToggle);
  dom.restartBtn.addEventListener('click', resetGame);
  dom.muteBtn.addEventListener('click', handleMuteToggle);

  dom.speedButtons.forEach((btn) => {
    btn.addEventListener('click', () => handleSpeedSelect(btn.dataset.speed));
  });

  dom.wallButtons.forEach((btn) => {
    btn.addEventListener('click', () => handleWallSelect(btn.dataset.wall));
  });

  dom.dpadButtons.forEach((btn) => {
    btn.addEventListener('click', () => handleDirectionInput(btn.dataset.dir));
  });

  window.addEventListener('resize', resizeCanvas);
  document.addEventListener('visibilitychange', () => {
    if (document.hidden && state.status === 'running') {
      state = Engine.togglePause(state);
      updateUI();
    }
  });

  resizeCanvas();
  updateUI();
  window.requestAnimationFrame(gameLoop);
})();
