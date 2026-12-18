import { test } from 'node:test';
import assert from 'node:assert/strict';
import { gameUrl, origin, allowed } from '../src/browser.js';
import { press } from '../src/game.js';

test('only local single-player mode is launched', () => {
  const url = new URL(gameUrl());
  assert.equal(url.searchParams.get('local'), '1');
  assert.equal(url.searchParams.get('play'), 'pc');
  assert.equal(url.searchParams.get('room'), 'simple-1');
  assert.ok(!url.searchParams.has('seed'));
});

test('fetch the game but block score registration, other servers and all writes', () => {
  assert.ok(allowed('GET', gameUrl()));
  assert.ok(allowed('GET', origin + '/build/wasm/example.wasm'));
  for (const url of [gameUrl(), origin + '/wasm/browser/app.js']) {
    for (const method of ['POST', 'PUT', 'DELETE']) assert.equal(allowed(method, url), false);
  }
  for (const path of ['session', 'check', 'submit']) {
    const url = origin + '/simple-rooms/high-score-' + path;
    assert.equal(allowed('GET', url), false);
    assert.equal(allowed('POST', url), false);
  }
  assert.equal(allowed('GET', 'https://example.com/wasm/browser/app.js'), false);
  assert.equal(allowed('GET', origin + '/simple-rooms'), false);
});

test('the driver uses the documented keys and releases all of them', () => {
  const down = new Set();
  globalThis.window = { dispatchEvent(event) {
    if (event.type === 'keydown') down.add(event.code);
    if (event.type === 'keyup') down.delete(event.code);
  } };
  globalThis.KeyboardEvent = class { constructor(type, { code }) { Object.assign(this, { type, code }); } };
  try {
    for (const [action, keys] of [
      [{ dir: 0, op: 'move' }, ['ArrowUp']],
      [{ dir: 1, op: 'dig' }, ['ArrowLeft', 'KeyZ']],
      [{ dir: 2, op: 'bury' }, ['ArrowDown', 'KeyX']],
      [{ dir: 3, op: 'move' }, ['ArrowRight']],
    ]) {
      const release = press(action);
      assert.deepEqual([...down].sort(), keys);
      release();
      assert.equal(down.size, 0);
    }
  } finally {
    delete globalThis.window;
    delete globalThis.KeyboardEvent;
  }
});
