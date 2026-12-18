// Directions follow the web client's order: up, left, down, right.
export function makeBoard({ width, height, floor }) {
  const stride = [-width, -1, width, 1];
  const center = new Int16Array(floor.length);
  const exposure = new Int16Array(floor.length);
  const exits = Array.from(floor, () => []);
  for (let cell = 0; cell < floor.length; cell++) {
    if (!floor[cell]) continue;
    const x = cell % width;
    const y = Math.floor(cell / width);
    center[cell] = Math.abs(x - (width >> 1)) + Math.abs(y - (height >> 1));
    // The longest corridors without a side exit are near the corners.
    const edge = Math.min(x, width - 1 - x, y, height - 1 - y);
    exposure[cell] = 12 * Math.max(0, 3 - edge) + 9 * Math.max(0, center[cell] - 13);
    for (let dir = 0; dir < 4; dir++) {
      const dest = cell + stride[dir];
      if (floor[dest] && (dir % 2 === 0 || y === Math.floor(dest / width))) {
        exits[cell].push({ cell: dest, dir });
      }
    }
  }
  // In a corridor the alien keeps going. At a junction prefer straight on
  // but retain a nonzero probability of turning around.
  const turns = exits.map(edges => stride.map((_, dir) => {
    const straight = edges.some(edge => edge.dir === dir);
    let options = edges;
    if (!straight || edges.length <= 2) {
      options = edges.filter(edge => edge.dir !== (dir ^ 2));
      if (!options.length) options = edges;
    }
    return options.map(edge => ({
      ...edge, weight: straight ? 0.5 / options.length + (edge.dir === dir ? 0.5 : 0) : 1 / options.length,
    }));
  }));
  return { width, height, floor, center, exposure, exits, turns, stride, n: floor.length };
}
