'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const Engine = require('../src/engine.js');

test('createInitialState centers a 3-segment snake facing RIGHT and places food outside the snake', () => {
  const state = Engine.createInitialState({ gridSize: 10, rng: () => 0 });
  assert.equal(state.status, 'idle');
  assert.equal(state.direction, 'RIGHT');
  assert.deepEqual(state.snake, [
    { x: 5, y: 5 },
    { x: 4, y: 5 },
    { x: 3, y: 5 },
  ]);
  assert.ok(state.food !== null);
  const foodOnSnake = state.snake.some((s) => s.x === state.food.x && s.y === state.food.y);
  assert.equal(foodOnSnake, false);
});

test('queueDirection buffers two rapid orthogonal turns without allowing 180-degree neck suicide', () => {
  let state = Engine.createInitialState({ gridSize: 12, rng: () => 0.99 });
  state = Engine.startGame(state);

  // Moving RIGHT: UP then LEFT in the same tick is valid (90 deg + 90 deg),
  // whereas immediate LEFT from RIGHT is rejected.
  state = Engine.queueDirection(state, 'UP');
  state = Engine.queueDirection(state, 'LEFT');
  assert.deepEqual(state.directionQueue, ['UP', 'LEFT']);

  const first = Engine.step(state, () => 0);
  assert.equal(first.event, 'moved');
  assert.equal(first.state.direction, 'UP');
  assert.deepEqual(first.state.snake[0], { x: 6, y: 5 });

  const second = Engine.step(first.state, () => 0);
  assert.equal(second.event, 'moved');
  assert.equal(second.state.direction, 'LEFT');
  assert.deepEqual(second.state.snake[0], { x: 5, y: 5 });
});

test('queueDirection ignores direct opposite direction and caps queue length at 2', () => {
  let state = Engine.createInitialState({ gridSize: 12, rng: () => 0 });
  state = Engine.startGame(state);

  const reversed = Engine.queueDirection(state, 'LEFT');
  assert.deepEqual(reversed.directionQueue, []);

  state = Engine.queueDirection(state, 'UP');
  state = Engine.queueDirection(state, 'LEFT');
  state = Engine.queueDirection(state, 'DOWN');
  assert.deepEqual(state.directionQueue, ['UP', 'LEFT']);
});

test('classic mode triggers gameover on wall collision, while wrap mode teleports cleanly', () => {
  const base = Engine.createInitialState({ gridSize: 8, wallMode: 'classic', rng: () => 0 });
  const atRightEdge = {
    ...base,
    status: 'running',
    snake: [
      { x: 7, y: 4 },
      { x: 6, y: 4 },
      { x: 5, y: 4 },
    ],
    food: { x: 0, y: 0 },
  };

  const classicHit = Engine.step(atRightEdge);
  assert.equal(classicHit.event, 'gameover');
  assert.equal(classicHit.state.status, 'gameover');
  assert.equal(classicHit.state.deathReason, 'wall');

  const wrapModeState = Engine.setWallMode(atRightEdge, 'wrap');
  const wrapped = Engine.step(wrapModeState);
  assert.equal(wrapped.event, 'moved');
  assert.equal(wrapped.state.status, 'running');
  assert.deepEqual(wrapped.state.snake[0], { x: 0, y: 4 });
});

test('chasing tail cell is allowed when not eating, but hits self when growing', () => {
  const base = Engine.createInitialState({ gridSize: 8, rng: () => 0 });
  // Square 4-segment snake where head at (3,3) moves LEFT into tail at (2,3)
  const chasingTail = {
    ...base,
    status: 'running',
    direction: 'LEFT',
    snake: [
      { x: 3, y: 3 },
      { x: 3, y: 4 },
      { x: 2, y: 4 },
      { x: 2, y: 3 },
    ],
    food: { x: 0, y: 0 },
  };

  const safeStep = Engine.step(chasingTail);
  assert.equal(safeStep.event, 'moved');
  assert.equal(safeStep.state.status, 'running');
  assert.deepEqual(safeStep.state.snake[0], { x: 2, y: 3 });

  // If moving UP into body segment (3,4) while facing DOWN:
  const selfCollisionState = {
    ...base,
    status: 'running',
    direction: 'DOWN',
    snake: [
      { x: 3, y: 3 },
      { x: 4, y: 3 },
      { x: 4, y: 4 },
      { x: 3, y: 4 },
      { x: 2, y: 4 },
    ],
    food: { x: 0, y: 0 },
  };

  const fatal = Engine.step(selfCollisionState);
  assert.equal(fatal.event, 'gameover');
  assert.equal(fatal.state.deathReason, 'self');
});

test('eating food grows snake, increments score, and accelerates tick within floor', () => {
  let state = Engine.createInitialState({ gridSize: 10, speed: 'normal', rng: () => 0 });
  state = {
    ...state,
    status: 'running',
    food: { x: 6, y: 5 },
  };

  const beforeTick = Engine.getTickIntervalMs(state);
  const ate = Engine.step(state, () => 0.5);

  assert.equal(ate.event, 'ate');
  assert.equal(ate.state.score, Engine.POINTS_PER_FOOD);
  assert.equal(ate.state.foodsEaten, 1);
  assert.equal(ate.state.snake.length, 4);
  assert.ok(ate.state.food !== null);
  assert.ok(Engine.getTickIntervalMs(ate.state) <= beforeTick);
});

test('filling the last open cell triggers won status', () => {
  const state = {
    gridSize: 6,
    wallMode: 'classic',
    speed: 'normal',
    direction: 'RIGHT',
    directionQueue: [],
    score: 320,
    foodsEaten: 32,
    status: 'running',
    deathReason: null,
    food: { x: 5, y: 5 },
    snake: (() => {
      const cells = [];
      for (let y = 0; y < 6; y += 1) {
        for (let x = 0; x < 6; x += 1) {
          if (!(x === 5 && y === 5)) {
            cells.push({ x, y });
          }
        }
      }
      // Put (4,5) as head so moving RIGHT eats (5,5)
      const withoutHead = cells.filter((c) => !(c.x === 4 && c.y === 5));
      return [{ x: 4, y: 5 }, ...withoutHead];
    })(),
  };

  const won = Engine.step(state);
  assert.equal(won.event, 'won');
  assert.equal(won.state.status, 'won');
  assert.equal(won.state.food, null);
  assert.equal(won.state.snake.length, 36);
});

test('togglePause switches between running and paused only', () => {
  let state = Engine.createInitialState({ gridSize: 10 });
  assert.equal(Engine.togglePause(state).status, 'idle');

  state = Engine.startGame(state);
  assert.equal(state.status, 'running');

  state = Engine.togglePause(state);
  assert.equal(state.status, 'paused');

  const frozen = Engine.step(state);
  assert.equal(frozen.event, null);
  assert.equal(frozen.state.status, 'paused');

  state = Engine.togglePause(state);
  assert.equal(state.status, 'running');
});
