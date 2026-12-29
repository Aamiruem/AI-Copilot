# Snake Arcade

A zero-dependency HTML5 Canvas Snake game with a pure, unit-tested game engine.

## Features
- **Smooth 60fps interpolated rendering** over deterministic grid logic
- **2-input turn buffer** to handle rapid cornering without accidental 180-degree self-collisions
- **Game modes**:
  - **Pace**: `Chill`, `Normal`, `Fast` (gradually accelerates as you eat)
  - **Walls**: `Classic` (arena walls end the run) or `Wrap` (portal edges)
- **Web Audio synth sound effects** with mute toggle (`M`)
- **Persistent high score** in `localStorage`
- **Desktop & mobile controls**: Arrow keys / `WASD`, `Space` or `P` to pause, `R` to restart, touch swipes, and an on-screen D-pad

## Running Locally
Open `index.html` directly in your browser, or run a local server:

```bash
npm start
```

## Running Tests

```bash
npm test
```
