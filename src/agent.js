import { forecast, NEVER } from './predict.js';

// Durations are in game frames. A key press changes the depth immediately,
// then the character is busy for six more frames. Five strokes finish on 29.
const STEP = 7;
const FULL = 5;
const finish = strokes => strokes ? 1 + (strokes - 1) * STEP : 0;
// Allow time for another full digging action after an interception. The
// weights used to rank feasible plans below are heuristics, not game rules.
const RESERVE = 36;

// Search by number of squares. For each destination keep the first safe
// route and its estimated duration, including turns and filling empty holes.
function routes({ exits, n }, s, holes, first) {
  const cost = new Int16Array(n).fill(NEVER);
  const direction = new Int8Array(n);
  const facing = new Int8Array(n);
  const cells = [s.player];
  cost[s.player] = 0;
  facing[s.player] = s.dir;

  for (let i = 0; i < cells.length; i++) {
    const from = cells[i];
    for (const { cell, dir } of exits[from]) {
      const hole = holes[cell];
      if (hole?.status || cost[cell] !== NEVER) continue;
      const turn = facing[from] === dir ? 0 : 2;
      const eta = cost[from] + STEP + (hole ? hole.size * STEP : turn);
      if (eta > 185) continue;
      // The player must get out of the old cell before contact and have
      // time to take a further step after reaching the new one.
      if (first[from] <= eta + s.speed || first[cell] <= eta + s.speed + STEP) continue;
      cost[cell] = eta;
      facing[cell] = dir;
      direction[cell] = from === s.player ? dir : direction[from];
      cells.push(cell);
    }
  }
  return { cells, cost, direction };
}

// Earliest possible contact around the player's back or sides. A full empty
// trap protects against the first alien, but a second one can free it.
function flankTime(edges, pos, target, { first, second, incoming }, holes, speed) {
  let danger = NEVER;
  for (const { cell, dir } of edges) {
    if (cell === target) continue;
    const hole = holes[cell];
    let time = incoming[4 * pos + dir] - speed;
    if (hole?.status) time = first[cell];
    else if (hole?.size === FULL) time = second[cell];
    danger = Math.min(danger, time);
  }
  return danger;
}

function intercept({ board, s, holes, risk, paths, goal, favorCenter }) {
  const { first, second, chance } = risk;
  let best = -Infinity;
  let plan;
  for (const pos of paths.cells) {
    const travel = paths.cost[pos];
    if (pos !== s.player && first[pos] < travel + RESERVE) continue;
    const edges = board.exits[pos];
    for (const { cell, dir } of edges) {
      const hole = holes[cell];
      if (hole?.status === 2) continue; // A shallow trap only delays its occupant.
      const caught = hole?.status === 1;
      const size = hole?.size ?? 0;
      const work = caught ? size : FULL - size;
      const ready = travel + finish(work);
      // The game processes the fifth dig before contact on the same frame.
      if (!caught && (!chance[cell] || first[cell] < ready)) continue;

      const flank = flankTime(edges, pos, cell, risk, holes, s.speed);
      const deadline = Math.min(flank, caught ? first[cell] : second[cell]);
      const done = caught ? ready : Math.max(ready + STEP, first[cell]) + finish(FULL);
      if (deadline <= done + RESERVE) continue;

      // Bank a catch first. For new traps prefer early, likely hits with a
      // short approach. A small commitment bonus reduces needless reversals.
      let value = caught ? 300 - travel
        : 150 * Math.min(1.4, chance[cell]) - first[cell] * 0.32 - travel * 0.25;
      value += 4 * size;
      if (s.enemies.length > 3) value += 7 * edges.length - 2 * board.center[pos];
      if (favorCenter && !caught && s.enemies.length > 2) value -= board.exposure[pos];
      if (goal === cell) value += 12;
      value -= 1.7 * Math.max(0, done + 45 - deadline);
      if (value <= best) continue;
      best = value;
      if (pos !== s.player) plan = { cell, dir: paths.direction[pos], op: 'move' };
      else plan = { cell, dir, op: caught ? 'bury' : work ? 'dig' : 'wait' };
    }
  }
  return plan;
}

// In a corridor a second alien may free the first before five strokes
// can bury it. Clear the opposite exit while there is still time to walk
// through. Check again after every stroke in case the pair changes course.
function escapePair({ board, s, risk, holes }) {
  const sides = board.exits[s.player];
  if (sides.length !== 2) return;
  for (const [index, { cell }] of sides.entries()) {
    const trap = holes[cell];
    if (!trap || trap.status === 2 || (!trap.status && trap.size < FULL)) continue;
    const capture = trap.status ? 0 : risk.first[cell];
    const rescue = trap.status ? risk.first[cell] : risk.second[cell];
    if (rescue > 100 || rescue - capture > finish(trap.size) + STEP) continue;
    const back = sides[1 - index];
    const hole = holes[back.cell];
    if (hole?.status) continue;
    const travel = (1 + (hole?.size ?? 0)) * STEP;
    const approach = risk.incoming[4 * s.player + back.dir];
    if (rescue <= travel || approach < travel + 68) continue;
    return { ...back, op: hole ? 'bury' : 'move' };
  }
}

// Without a safe interception, compare refuges. Sort the required traps by
// deadline and account for the work already spent on every earlier trap.
function defend({ board, s, holes, risk, paths, last, favorCenter }) {
  const { first, second, incoming } = risk;
  let best = -Infinity;
  let plan;
  for (const pos of paths.cells) {
    const travel = paths.cost[pos];
    if (travel > 105) continue;
    const tasks = [];
    let safe = NEVER;
    let caught;
    for (const edge of board.exits[pos]) {
      const { cell, dir } = edge;
      const h = holes[cell];
      if (h?.status) {
        safe = Math.min(safe, first[cell]);
        // If several catches are available, the center strategy also
        // prefers to open the exit farthest in time from the next alien.
        if (h.status === 1 && first[cell] > travel + h.size * STEP + 6 &&
            (!favorCenter || !caught || first[cell] > first[caught.cell])) caught = edge;
      } else {
        const due = incoming[4 * pos + dir] - 2 * s.speed;
        if (due > 230) continue;
        safe = Math.min(safe, second[cell]);
        if (h?.size !== FULL) tasks.push({ cell, dir, due, work: (FULL - (h?.size ?? 0)) * STEP });
      }
    }
    tasks.sort((a, b) => a.due - b.due);
    let done = travel;
    let slack = NEVER;
    for (const task of tasks) {
      done += task.work;
      const spare = task.due - done + STEP - 1;
      slack = Math.min(slack, spare);
      if (spare < 0) safe = Math.min(safe, task.due + s.speed);
    }
    const value = Math.min(safe, 145) + Math.min(slack, 55) * 0.45
      + Math.min(first[pos], 120) * 0.45 + Math.min(second[pos], 160) * 0.15
      - travel * 0.5 + 5 * board.exits[pos].length - board.center[pos] * 0.8
      - (pos === last ? 4 : 0) - (favorCenter ? 0.38 * board.exposure[pos] : 0);
    if (value <= best) continue;
    best = value;
    if (pos !== s.player) plan = { dir: paths.direction[pos], op: 'move' };
    else if (caught && slack >= holes[caught.cell].size * STEP) plan = { ...caught, op: 'bury' };
    else if (tasks.length && tasks[0].due < 90) plan = { ...tasks[0], op: 'dig' };
    else plan = undefined;
  }
  return plan;
}

export function createAgent(board, { favorCenter = true } = {}) {
  let goal;
  let last;
  let releaseFrame = -1;
  function choose(s) {
    if (s.busy || !s.enabled || s.lives <= 0 || s.time === releaseFrame || !s.enemies.length) return;
    const holes = Array(board.n);
    for (const hole of s.holes) holes[hole.cell] = hole;
    const risk = forecast(board, s, holes);
    const paths = routes(board, s, holes, risk.first);
    const context = { board, s, holes, risk, paths, goal, last, favorCenter };
    const plan = intercept(context) ?? escapePair(context) ?? defend(context);
    if (!plan) return;
    goal = plan.cell;
    if (plan.op === 'wait') return;
    if (plan.op === 'move') {
      const next = s.player + board.stride[plan.dir];
      if (holes[next]) return { op: 'bury', dir: plan.dir, cell: next };
      // Release for one frame after turning so the next tap starts walking.
      if (plan.dir !== s.dir) releaseFrame = s.time + 1;
      else last = s.player;
    }
    return plan;
  }
  return { choose };
}
