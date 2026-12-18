// Reference policy: never leave the spawn point. Dig on every open side,
// immediately bury a catch, and rebuild each trap after use.
export function stationary(board) {
  return {
    choose(s) {
      if (s.busy || !s.enabled || s.lives <= 0 || !s.enemies.length) return;
      const sides = board.exits[s.player];
      for (const edge of sides) {
        if (s.holes.some(h => h.cell === edge.cell && h.status === 1)) {
          return { ...edge, op: 'bury' };
        }
      }
      for (const edge of sides) {
        if (!s.holes.some(h => h.cell === edge.cell && (h.size === 5 || h.status))) {
          return { ...edge, op: 'dig' };
        }
      }
    },
  };
}
