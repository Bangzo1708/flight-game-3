// input.js — keyboard + mouse controls for Sayap Kobar.
// Arrow keys / WASD fly the plane, Shift/Ctrl (or W/S) work the throttle,
// mouse position steers when the pointer is held down over the canvas.
// Exposes a single `readInput()` snapshot each frame.

const keys = new Set();
let mouse = { x: 0, y: 0, down: false, active: false };
let canvasEl = null;

export function bindInput(canvas) {
  canvasEl = canvas;
  window.addEventListener('keydown', (e) => {
    if (['ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight', ' '].includes(e.key)) e.preventDefault();
    keys.add(e.key.length === 1 ? e.key.toLowerCase() : e.key);
  });
  window.addEventListener('keyup', (e) => {
    keys.delete(e.key.length === 1 ? e.key.toLowerCase() : e.key);
  });
  canvas.addEventListener('pointerdown', (e) => {
    mouse.down = true; mouse.active = true; updateMouse(e);
  });
  window.addEventListener('pointerup', () => { mouse.down = false; });
  window.addEventListener('pointermove', (e) => { if (mouse.down) updateMouse(e); });
  window.addEventListener('blur', () => { keys.clear(); mouse.down = false; });
}

function updateMouse(e) {
  if (!canvasEl) return;
  const r = canvasEl.getBoundingClientRect();
  mouse.x = (e.clientX - r.left) / r.width - 0.5; // -0.5 .. 0.5
  mouse.y = (e.clientY - r.top) / r.height - 0.5;
}

export function keyPressed(code) { return keys.has(code); }

export function consumeKey(code) {
  if (keys.has(code)) { keys.delete(code); return true; }
  return false;
}

// Snapshot of the pilot's intent this frame: -1..1 pitch/bank, throttle delta.
export function readInput() {
  let pitch = 0, bank = 0, throttleDelta = 0;
  if (keys.has('ArrowUp') || keys.has('w')) pitch -= 1;
  if (keys.has('ArrowDown') || keys.has('s')) pitch += 1;
  if (keys.has('ArrowLeft') || keys.has('a')) bank -= 1;
  if (keys.has('ArrowRight') || keys.has('d')) bank += 1;
  if (keys.has('Shift')) throttleDelta += 1;
  if (keys.has('Control')) throttleDelta -= 1;
  if (mouse.down && mouse.active) {
    bank += Math.max(-1, Math.min(1, mouse.x * 2.4));
    pitch += Math.max(-1, Math.min(1, mouse.y * 2.2));
  }
  return {
    pitch: Math.max(-1, Math.min(1, pitch)),
    bank: Math.max(-1, Math.min(1, bank)),
    throttleDelta,
  };
}
