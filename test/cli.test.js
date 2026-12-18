import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const play = fileURLToPath(new URL('../play.js', import.meta.url));
const run = (...args) => spawnSync(process.execPath, [play, ...args], {
  encoding: 'utf8', timeout: 8000,
  // CLI checks must not rely on a browser being installed.
  env: { ...process.env, PLAYWRIGHT_BROWSERS_PATH: 'no-browsers' },
});

test('help describes the available controls without launching a browser', () => {
  const { status, stdout } = run('--help');
  assert.equal(status, 0);
  for (const flag of ['--headless', '--speed', '--target', '--frames', '--games', '--strategy', '--record', '--no-record', '--record-speed']) {
    assert.ok(stdout.includes(flag));
  }
});

test('invalid limits, speeds and strategy names fail before browser startup', () => {
  for (const [option, value] of [
    ['frames', '0'], ['games', '1.1'], ['target', '-10'],
    ['target', '9007199254740992'], ['speed', '8'], ['strategy', 'unknown'],
    ['record-speed', '0'], ['record-speed', '2.5'],
  ]) {
    const { status, stderr } = run('--' + option + '=' + value);
    assert.equal(status, 1);
    assert.ok(stderr.includes('--' + option));
  }
});

test('recording options cannot be combined with --no-record', () => {
  for (const option of ['--record', '--record-speed=7']) {
    const { status, stderr } = run('--no-record', option);
    assert.equal(status, 1);
    assert.match(stderr, /--no-record/);
  }
});

test('default and explicit recording report a missing encoder before browser startup', () => {
  for (const args of [[], ['--record']]) {
    const result = spawnSync(process.execPath, [play, '--headless', ...args], {
      env: { ...process.env, PATH: '', PLAYWRIGHT_BROWSERS_PATH: 'no-browsers' },
      encoding: 'utf8', timeout: 8000,
    });
    assert.equal(result.status, 1);
    assert.match(result.stderr, /FFmpeg.*--no-record/);
  }
});
