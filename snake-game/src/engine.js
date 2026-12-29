(function (root, factory) {
  if (typeof module === 'object' && module.exports) {
    module.exports = factory();
  } else {
    root.SnakeEngine = factory();
  }
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  'use strict';

  const DIRECTIONS = Object.freeze({
    UP: Object.freeze({ name: 'UP', x: 0, y: -1 }),
    DOWN: Object.freeze({ name: 'DOWN', x: 0, y: 1 }),
    LEFT: Object.freeze({ name: 'LEFT', x: -1, y: 0 }),
    RIGHT: Object.freeze({ name: 'RIGHT', x: 1, y: 0 }),
  });

  const SPEED_PRESETS = Object.freeze({
    chill: Object.freeze({ label: 'Chill', baseMs: 150, minMs: 92, stepMs: 1.5 }),
    normal: Object.freeze({ label: 'Normal', baseMs: 115, minMs: 65, stepMs: 2 }),
    fast: Object.freeze({ label: 'Fast', baseMs: 82, minMs: 48, stepMs: 1.5 }),
  });

  const WALL_MODES = Object.freeze({
    CLASSIC: 'classic',
    WRAP: 'wrap',
  });

  const MAX_DIRECTION_QUEUE = 2;
  const POINTS_PER_FOOD = 10;

  function isOpposite(dirA, dirB) {
    return dirA.x + dirB.x === 0 && dirA.y + dirB.y === 0;
  }

  function pointKey(point) {
    return `${point.x},${point.y}`;
  }

  function spawnFood(gridSize, snake, rng = Math.random) {
    const occupied = new Set(snake.map(pointKey));
    const freeCells = [];

    for (let y = 0; y < gridSize; y += 1) {
      for (let x = 0; x < gridSize; x += 1) {
        if (!occupied.has(`${x},${y}`)) {
          freeCells.push({ x, y });
        }
      }
    }

    if (freeCells.length === 0) {
      return null;
    }

    const index = Math.min(freeCells.length - 1, Math.floor(rng() * freeCells.length));
    return freeCells[index];
  }

  function createInitialState(options = {}) {
    const gridSize = Number.isInteger(options.gridSize) && options.gridSize >= 6 ? options.gridSize : 20;
    const wallMode = options.wallMode === WALL_MODES.WRAP ? WALL_MODES.WRAP : WALL_MODES.CLASSIC;
    const speed = Object.prototype.hasOwnProperty.call(SPEED_PRESETS, options.speed)
      ? options.speed
      : 'normal';
    const rng = typeof options.rng === 'function' ? options.rng : Math.random;

    const centerY = Math.floor(gridSize / 2);
    const headX = Math.floor(gridSize / 2);
    const snake = [
      { x: headX, y: centerY },
      { x: headX - 1, y: centerY },
      { x: headX - 2, y: centerY },
    ];

    return {
      gridSize,
      wallMode,
      speed,
      snake,
      direction: 'RIGHT',
      directionQueue: [],
      food: spawnFood(gridSize, snake, rng),
      score: 0,
      foodsEaten: 0,
      status: 'idle',
      deathReason: null,
    };
  }

  function startGame(state) {
    if (state.status !== 'idle') {
      return state;
    }
    return {
      ...state,
      status: 'running',
    };
  }

  function togglePause(state) {
    if (state.status === 'running') {
      return { ...state, status: 'paused' };
    }
    if (state.status === 'paused') {
      return { ...state, status: 'running' };
    }
    return state;
  }

  function queueDirection(state, dirName) {
    if (!Object.prototype.hasOwnProperty.call(DIRECTIONS, dirName)) {
      return state;
    }
    if (state.status === 'paused' || state.status === 'gameover' || state.status === 'won') {
      return state;
    }

    const candidate = DIRECTIONS[dirName];
    const lastPlannedName =
      state.directionQueue.length > 0
        ? state.directionQueue[state.directionQueue.length - 1]
        : state.direction;
    const lastPlanned = DIRECTIONS[lastPlannedName];

    // Prevent reversing directly into the snake's neck.
    if (isOpposite(candidate, lastPlanned)) {
      return state;
    }

    if (state.status === 'idle') {
      const nextQueue = dirName === state.direction ? [] : [dirName];
      return {
        ...state,
        status: 'running',
        directionQueue: nextQueue,
      };
    }

    if (dirName === lastPlannedName || state.directionQueue.length >= MAX_DIRECTION_QUEUE) {
      return state;
    }

    return {
      ...state,
      directionQueue: [...state.directionQueue, dirName],
    };
  }

  function setSpeed(state, speed) {
    if (!Object.prototype.hasOwnProperty.call(SPEED_PRESETS, speed)) {
      return state;
    }
    return { ...state, speed };
  }

  function setWallMode(state, wallMode) {
    if (wallMode !== WALL_MODES.CLASSIC && wallMode !== WALL_MODES.WRAP) {
      return state;
    }
    return { ...state, wallMode };
  }

  function getTickIntervalMs(state) {
    const preset = SPEED_PRESETS[state.speed] || SPEED_PRESETS.normal;
    return Math.max(
      preset.minMs,
      Math.round(preset.baseMs - state.foodsEaten * preset.stepMs)
    );
  }

  function step(state, rng = Math.random) {
    if (state.status !== 'running') {
      return { state, event: null };
    }

    const nextDirectionName =
      state.directionQueue.length > 0 ? state.directionQueue[0] : state.direction;
    const nextQueue =
      state.directionQueue.length > 0 ? state.directionQueue.slice(1) : state.directionQueue;
    const vector = DIRECTIONS[nextDirectionName];
    const head = state.snake[0];

    let nextX = head.x + vector.x;
    let nextY = head.y + vector.y;

    if (state.wallMode === WALL_MODES.WRAP) {
      nextX = (nextX + state.gridSize) % state.gridSize;
      nextY = (nextY + state.gridSize) % state.gridSize;
    } else if (
      nextX < 0 ||
      nextX >= state.gridSize ||
      nextY < 0 ||
      nextY >= state.gridSize
    ) {
      return {
        state: {
          ...state,
          direction: nextDirectionName,
          directionQueue: nextQueue,
          status: 'gameover',
          deathReason: 'wall',
        },
        event: 'gameover',
      };
    }

    const nextHead = { x: nextX, y: nextY };
    const ateFood =
      state.food !== null &&
      nextHead.x === state.food.x &&
      nextHead.y === state.food.y;

    // Exclude the tail cell when not growing because it vacates on this tick.
    const bodyToCheck = ateFood ? state.snake : state.snake.slice(0, -1);
    const hitSelf = bodyToCheck.some(
      (segment) => segment.x === nextHead.x && segment.y === nextHead.y
    );

    if (hitSelf) {
      return {
        state: {
          ...state,
          direction: nextDirectionName,
          directionQueue: nextQueue,
          status: 'gameover',
          deathReason: 'self',
        },
        event: 'gameover',
      };
    }

    const nextSnake = ateFood
      ? [nextHead, ...state.snake]
      : [nextHead, ...state.snake.slice(0, -1)];

    if (ateFood) {
      const nextScore = state.score + POINTS_PER_FOOD;
      const nextFoodsEaten = state.foodsEaten + 1;
      const nextFood = spawnFood(state.gridSize, nextSnake, rng);

      if (nextFood === null) {
        return {
          state: {
            ...state,
            snake: nextSnake,
            direction: nextDirectionName,
            directionQueue: nextQueue,
            food: null,
            score: nextScore,
            foodsEaten: nextFoodsEaten,
            status: 'won',
          },
          event: 'won',
        };
      }

      return {
        state: {
          ...state,
          snake: nextSnake,
          direction: nextDirectionName,
          directionQueue: nextQueue,
          food: nextFood,
          score: nextScore,
          foodsEaten: nextFoodsEaten,
        },
        event: 'ate',
      };
    }

    return {
      state: {
        ...state,
        snake: nextSnake,
        direction: nextDirectionName,
        directionQueue: nextQueue,
      },
      event: 'moved',
    };
  }

  return {
    DIRECTIONS,
    SPEED_PRESETS,
    WALL_MODES,
    POINTS_PER_FOOD,
    createInitialState,
    startGame,
    togglePause,
    queueDirection,
    setSpeed,
    setWallMode,
    getTickIntervalMs,
    spawnFood,
    step,
  };
});
