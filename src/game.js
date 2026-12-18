// Read only the values used by the single-player web client. The game owns
// movement, collision detection, scoring, random decisions and stage changes.
const arrows = ['ArrowUp', 'ArrowLeft', 'ArrowDown', 'ArrowRight'];

export function readBoard(m) {
  const width = m._HeianCanvasMapWidth();
  const height = m._HeianCanvasMapHeight();
  const floor = new Uint8Array(width * height);
  for (let i = 0; i < floor.length; i++) {
    floor[i] = m._HeianCanvasMapCell(i % width, Math.floor(i / width)) !== 1;
  }
  return { width, height, floor };
}

export function observe(m) {
  const width = m._HeianCanvasMapWidth();
  const block = m._HeianCanvasBlockSize();
  const player = m._HeianCanvasPlayerX(0) + width * m._HeianCanvasPlayerY(0);
  const enemies = [];
  const holes = [];
  for (let i = 0; i < m._HeianCanvasEnemyCount(); i++) {
    if (!m._HeianCanvasEnemyEnabled(i)) continue;
    const x = m._HeianCanvasEnemyX(i);
    const y = m._HeianCanvasEnemyY(i);
    const half = m._HeianCanvasEnemyDrawX(i) !== (x + 1) * block ||
                 m._HeianCanvasEnemyDrawY(i) !== (y + 4) * block;
    enemies.push({
      id: i, cell: x + width * y, dir: m._HeianCanvasEnemyDirection(i), half,
      status: m._HeianCanvasEnemyStatus(i), time: m._HeianCanvasEnemyTime(i),
    });
  }
  for (let i = 0; i < m._HeianCanvasHoleCount(); i++) {
    if (!m._HeianCanvasHoleActive(i)) continue;
    holes.push({
      cell: m._HeianCanvasHoleX(i) + width * m._HeianCanvasHoleY(i),
      size: m._HeianCanvasHoleSize(i), status: m._HeianCanvasHoleStatus(i),
    });
  }
  return {
    player, dir: m._HeianCanvasPlayerDirection(0), busy: m._HeianCanvasPlayerMoveCounter(0),
    lives: m._HeianCanvasPlayerLives(0), score: m._HeianCanvasPlayerScore(0) * 100,
    enabled: !!m._HeianCanvasPlayerEnabled(0), stage: m._HeianCanvasStage() + 1,
    time: m._HeianCanvasGameTime(), speed: m._HeianCanvasEnemySpeed(),
    next: m._HeianParityLatestEnemyMoveCounter(), swarm: !!m._HeianCanvasHanranActive(),
    enemies, holes,
  };
}

export function keysFor({ dir, op }) {
  const keys = [arrows[dir]];
  if (op === 'dig') keys.push('KeyZ');
  if (op === 'bury') keys.push('KeyX');
  return keys;
}

export function press(action) {
  const keys = keysFor(action);
  const dispatch = (type, code) => window.dispatchEvent(new KeyboardEvent(type, {
    code, key: code.startsWith('Key') ? code.slice(-1).toLowerCase() : code,
    bubbles: true, cancelable: true,
  }));
  for (const code of keys) dispatch('keydown', code);
  return () => {
    for (const code of keys) dispatch('keyup', code);
  };
}
