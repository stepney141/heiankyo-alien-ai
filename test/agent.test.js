import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createAgent } from '../src/agent.js';
import { makeBoard } from '../src/board.js';
import { forecast } from '../src/predict.js';
import { stationary } from '../src/stationary.js';

function map(...rows) {
  return makeBoard({
    width: rows[0].length, height: rows.length,
    floor: Uint8Array.from(rows.join(''), c => c === '.'),
  });
}

// Deliberately artificial corridors, independent of any online board.
const road = map('.'.repeat(27));
const player = 13;
const enemy = (cell, dir = 1) => ({ cell, dir, half: false, status: 0, time: 0 });
const scene = (overrides = {}) => ({
  player, enabled: true, dir: 3, busy: 0, stage: 1, time: 120, speed: 5, next: 5,
  enemies: [enemy(player + 4)], holes: [], ...overrides,
});
const decide = s => createAgent(road).choose(s);

test('a wall or row boundary cannot be crossed, including at the edge of a board', () => {
  const board = map('..#.', '.#..');
  assert.deepEqual(board.exits[3].map(e => e.cell), [7]);
  assert.deepEqual(board.exits[4].map(e => e.cell), [0]);
  assert.deepEqual(board.exits[2], []);
});

test('each of two approaching aliens contributes its own arrival time', () => {
  const s = scene({ enemies: [enemy(player - 4, 3), enemy(player + 6)] });
  const p = forecast(road, s, []);
  assert.equal(p.first[player], 40);
  assert.equal(p.second[player], 60);
  s.enemies.reverse();
  assert.deepEqual(forecast(road, s, []), p);
});

test('a return visit by the same alien cannot rescue itself', () => {
  const board = map('.....', '.###.', '.....');
  const s = scene({ player: 1, enemies: [enemy(0, 3)] });
  const p = forecast(board, s, []);
  assert.equal(p.first[1], 10);
  assert.ok(p.second[1] > 220);
});

test('an alien already halfway to the next square arrives at the next movement tick', () => {
  const e = { ...enemy(player + 2), half: true };
  const p = forecast(road, scene({ next: 3, enemies: [e] }), []);
  assert.equal(p.first[player + 1], 3);
  assert.equal(p.first[player], 13);
});

test('a complete trap intercepts traffic, a partial one does not', () => {
  const holes = [];
  holes[player + 1] = { cell: player + 1, size: 4, status: 0 };
  assert.ok(forecast(road, scene(), holes).chance[player] > 0);
  holes[player + 1].size = 5;
  assert.equal(forecast(road, scene(), holes).chance[player], 0);
});

test('in a straight corridor, dig if there is time, retreat if there is not', () => {
  for (const sign of [-1, 1]) {
    const toward = sign === 1 ? 3 : 1;
    const away = sign === 1 ? 1 : 3;
    const dig = decide(scene({ enemies: [enemy(player + sign * 4, away)] }));
    assert.equal(dig.op, 'dig');
    assert.equal(dig.dir, toward);
    const retreat = decide(scene({ enemies: [enemy(player + sign * 3, away)] }));
    assert.equal(retreat.op, 'move');
    assert.equal(retreat.dir, away);
  }
});

test('wait with a full trap and immediately bury an isolated catch at each depth', () => {
  const cell = player + 1;
  const full = { cell, status: 0, size: 5 };
  const waiting = decide(scene({ enemies: [enemy(player + 2)], holes: [full] }));
  assert.equal(waiting, undefined);
  for (let size = 5; size >= 1; size--) {
    const action = decide(scene({
      enemies: [{ ...enemy(cell), status: 1, time: 5 }],
      holes: [{ cell, status: 1, size }],
    }));
    assert.equal(action.op, 'bury');
    assert.equal(action.dir, 3);
  }
});

test('an imminent rescue makes a five-stroke burial unsafe', () => {
  const cell = player + 1;
  const s = scene({
    enemies: [{ ...enemy(cell), status: 1 }, enemy(player + 3)],
    holes: [{ cell, status: 1, size: 5 }],
  });
  const action = decide(s);
  assert.equal(action?.op, 'move');
  assert.equal(action.dir, 1);
});

test('no repeated commands during the action animation or between stages', () => {
  for (const choose of [createAgent(road).choose, stationary(road).choose]) {
    assert.equal(choose(scene({ busy: 1 })), undefined);
    assert.equal(choose(scene({ enabled: false })), undefined);
    assert.equal(choose(scene({ enemies: [] })), undefined);
  }
});

test('the stationary comparison policy never walks or digs a sixth time', () => {
  const bot = stationary(road);
  const holes = [-1, 1].map(d => ({ cell: player + d, status: 0, size: 5 }));
  assert.equal(bot.choose(scene()).op, 'dig');
  assert.equal(bot.choose(scene({ holes })), undefined);
  holes[1].status = 1;
  assert.equal(bot.choose(scene({ holes })).op, 'bury');
});

test('high-speed interception respects the observed short half-step in each cycle', () => {
  // On stages 9 and 18 the first six half steps occur on frames
  // 5, 10, 15, 20, 25 and 29. Stage 6 has constant five-frame spacing.
  for (const [stage, frames] of [[6, 30], [9, 29], [18, 29]]) {
    const s = scene({ stage, time: 0, enemies: [enemy(player + 3)] });
    assert.equal(forecast(road, s, []).first[player], frames);
  }
});

test('at a junction the forecast accounts for both possible side turns', () => {
  const board = map('#.#', '...', '#.#');
  const p = forecast(board, scene({ enemies: [enemy(4, 3)] }), []);
  assert.equal(p.first[1], 10);
  assert.equal(p.first[7], 10);
  assert.ok(p.chance[5] > p.chance[1]);
  assert.ok(Math.abs(p.chance[1] - p.chance[7]) < 1e-6);
});

test('the same observation never mutates when comparing strategies', () => {
  const s = scene({ holes: [{ cell: player + 1, status: 0, size: 4 }] });
  const copy = structuredClone(s);
  decide(s);
  stationary(road).choose(s);
  assert.deepEqual(s, copy);
});

test('when both approaches need a trap, dig on the tighter deadline first', () => {
  for (const sign of [-1, 1]) {
    // The adjacent targets will be reached in 40 and 70 frames. The two
    // traps require 29 and 64 frames, respectively, from the first stroke.
    const dir = sign === 1 ? 3 : 1;
    const left = enemy(player + sign * 5, dir ^ 2);
    const right = enemy(player - sign * 8, dir);
    for (const enemies of [[left, right], [right, left]]) {
      const action = decide(scene({ enemies }));
      assert.equal(action.op, 'dig');
      assert.equal(action.dir, dir);
    }
  }
});

test('a shallow trap buys time to retreat but cannot safely contain an alien', () => {
  const cell = player + 1;
  const action = decide(scene({
    dir: 1, enemies: [{ ...enemy(cell), status: 2, time: 47 }],
    holes: [{ cell, size: 3, status: 2 }],
  }));
  assert.equal(action?.op, 'move');
  assert.equal(action?.dir, 1);
});

test('a spent last life disables both policies', () => {
  const s = scene({ lives: 0 });
  assert.equal(decide(s), undefined);
  assert.equal(stationary(road).choose(s), undefined);
});

test('clear the back trap before a pair of aliens can free each other in front', () => {
  for (const sign of [-1, 1]) {
    const front = sign === 1 ? 3 : 1;
    // The first two aliens reach the front trap on frames 40 and 50.
    // A third approaches from behind. There are 42 frames of work to
    // clear the other side and walk out before the rescue.
    const bot = createAgent(road);
    for (let stroke = 0; stroke <= 5; stroke++) {
      const elapsed = 7 * stroke;
      const steps = Math.floor(elapsed / 10);
      const enemies = [5, 6, -12].map(offset => {
        const distance = offset - Math.sign(offset) * steps;
        const dir = offset > 0 ? front ^ 2 : front;
        return { ...enemy(player + sign * distance, dir), half: elapsed % 10 >= 5 };
      });
      const holes = [{ cell: player + sign, status: 0, size: 5 }];
      if (stroke < 5) holes.push({ cell: player - sign, status: 0, size: 5 - stroke });
      const a = bot.choose(scene({
        enemies, holes, time: 120 + elapsed, next: 5 - elapsed % 5,
        dir: stroke === 0 ? front : front ^ 2,
      }));
      assert.equal(a?.op, stroke < 5 ? 'bury' : 'move');
      assert.equal(a.dir, front ^ 2);
    }
  }
});

test('the fifth stroke can land on the same frame as the alien, but no later', () => {
  // In the public client, a hole of depth four catches the approaching
  // alien even when both move on the same frame. Test either side of 29.
  for (const [next, op] of [[3, 'move'], [4, 'dig'], [5, 'dig']]) {
    const s = scene({ stage: 6, next });
    for (const favorCenter of [false, true]) {
      assert.equal(createAgent(road, { favorCenter }).choose(s).op, op);
    }
  }
});

test('the center strategy opens an exit away from an imminent rescue when both traps are occupied', () => {
  const holes = [-1, 1].map(d => ({ cell: player + d, status: 1, size: 5 }));
  const caught = holes.map(h => ({ ...enemy(h.cell), status: 1 }));
  for (const sign of [-1, 1]) {
    // There is time to bury one catch and walk one square, but not to
    // finish two burials before the third alien reaches the nearer trap.
    const away = sign === 1 ? 1 : 3;
    const enemies = [...caught, enemy(player + sign * 6, away)];
    const action = createAgent(road, { favorCenter: true }).choose(scene({ enemies, holes }));
    assert.equal(action.op, 'bury');
    assert.equal(action.dir, away);
  }
});
