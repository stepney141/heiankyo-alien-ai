export const NEVER = 10000;
const HORIZON = 220;
const MAX_DEPTH = 19;
const MIN_PROBABILITY = 0.014;

// At high speed the game shortens every fifth half-step. Count from the
// next observed movement tick instead of assuming a constant cell duration.
function clock(s) {
  const fast = s.speed === 5 && (s.stage - 1) % 9 >= 6;
  const ticks = new Int16Array(64);
  ticks[1] = s.next || s.speed;
  for (let i = 2; i < ticks.length; ++i) {
    const at = ticks[i - 1];
    ticks[i] = at + (fast && (s.time + at) % 24 === 1 ? 4 : s.speed);
  }
  return ticks;
}

// Times are in game frames from the current observation. Combine alternate
// paths of one alien before comparing it with the next. Chance is a weighted
// traffic estimate, so it may exceed 1 where several paths converge.
export function forecast(board, s, holes) {
  const { n, stride, turns } = board;
  const first = new Int16Array(n).fill(NEVER);
  const second = new Int16Array(n).fill(NEVER);
  const incoming = new Int16Array(n * 4).fill(NEVER);
  const chance = new Float32Array(n);
  const arrival = new Int16Array(n);
  const traffic = new Float32Array(n);
  const visited = new Int16Array(n);
  const ticks = clock(s);
  for (const enemy of s.enemies) {
    arrival.fill(NEVER);
    traffic.fill(0);
    const touched = [];
    function visit(cell, dir, index, probability, depth, blocked = false) {
      const time = ticks[index];
      if (!board.floor[cell] || depth > MAX_DEPTH || time > HORIZON || probability < MIN_PROBABILITY) return;
      if (arrival[cell] === NEVER) touched.push(cell);
      if (time < arrival[cell]) arrival[cell] = time;
      if (!visited[cell] && time > 0) {
        if (!blocked) traffic[cell] += probability / (1 + time / 100);
        const edge = 4 * cell + (dir ^ 2);
        if (time < incoming[edge]) incoming[edge] = time;
      }
      if (holes[cell]?.size === 5 && !holes[cell].status) blocked = true;
      visited[cell]++;
      for (const turn of turns[cell][dir]) {
        visit(turn.cell, turn.dir, index + 2, probability * turn.weight, depth + 1, blocked);
      }
      visited[cell]--;
    }
    if (enemy.status === 2) {
      // A shallow hole only stalls the alien. It can attack the adjacent
      // player as soon as its counter goes past 50, even before a full step.
      visit(enemy.cell, enemy.dir, Math.max(1, 51 - enemy.time), 1, 0);
    } else if (enemy.status === 1) {
      visit(enemy.cell, enemy.dir, Math.max(0, 50 - enemy.time), 1, 0);
    } else if (enemy.half) {
      visit(enemy.cell + stride[enemy.dir], enemy.dir, 1, 1, 0);
      arrival[enemy.cell] = 0;
      touched.push(enemy.cell);
    } else {
      visit(enemy.cell, enemy.dir, 0, 1, 0);
      arrival[enemy.cell] = 0;
    }
    for (const cell of touched) {
      const t = arrival[cell];
      if (t === NEVER) continue;
      if (t < first[cell]) {
        second[cell] = first[cell];
        first[cell] = t;
      } else if (t < second[cell]) {
        second[cell] = t;
      }
      chance[cell] += traffic[cell];
      arrival[cell] = NEVER;
    }
  }
  return { first, second, chance, incoming };
}
