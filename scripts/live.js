import assert from 'node:assert/strict';
import { launch, openGame, bundle, allowed } from '../src/browser.js';

const { browser, context } = await launch(true);
try {
  const script = await bundle();
  const page = await context.newPage();
  const errors = [];
  page.on('pageerror', e => errors.push(e.message));
  page.on('response', response => {
    if (!allowed(response.request().method(), response.url())) errors.push(response.url());
  });
  const options = { strategy: 'hunt', headless: true, frames: 18000, speed: 'max', target: 1200 };
  let result = await openGame(page, script, options);
  assert.equal(result.score, 0);
  assert.equal(result.stage, 1);
  const timeline = [];
  await page.evaluate(() => {
    window.observedInputs = [];
    window.addEventListener('keydown', ({ code }) => {
      if (code.startsWith('Arrow')) {
        const m = window.Module;
        window.observedInputs.push({
          stage: m._HeianCanvasStage() + 1,
          from: [m._HeianCanvasPlayerX(0), m._HeianCanvasPlayerY(0)],
          keys: [],
        });
      }
      window.observedInputs.at(-1).keys.push(code);
    });
  });
  for (;;) {
    if (result.capture.lines) timeline.push(...result.capture.lines.trim().split('\n').map(line => JSON.parse(line)));
    assert.equal(result.capture.samples.length, 0);
    if (result.reason) break;
    result = await page.evaluate(() => window.heianAI.chunk());
  }
  assert.equal(result.reason, 'target');
  assert.ok(result.score >= options.target);
  const observed = await page.evaluate(() => ({
    score: window.Module._HeianCanvasPlayerScore(0),
    players: window.Module._HeianCanvasPlayerCount(),
    running: window.HeianBrowserHost.isRunning(),
    png: document.querySelector('#heian-canvas').toDataURL().split(',')[1],
    inputs: window.observedInputs,
  }));
  assert.equal(observed.players, 1);
  assert.equal(observed.running, true);
  assert.equal(observed.score * 100, result.score);
  assert.equal(observed.png, result.capture.png);
  const inputs = timeline.filter(row => row.type === 'input');
  assert.ok(inputs.length > 0);
  assert.equal(inputs.length, result.capture.inputs);
  assert.deepEqual(inputs.map(({ from, keys, stage }) => ({ from, keys, stage })), observed.inputs);
  const gains = timeline.filter(row => row.type === 'score');
  assert.equal(gains.reduce((total, row) => total + row.delta, 0), result.score);
  assert.equal(gains.at(-1).frame, result.frames);
  console.log(`公式版 ${result.version} で${result.frames}フレーム後に${result.score}点を確認しました。`);

  await openGame(page, script, {
    ...options, headless: false, strategy: 'center', speed: '1', target: 0, frames: 130,
    record: true, recordSpeed: 7,
  });
  assert.match(await page.locator('#pilot .mode').textContent(), /中央寄り/);
  assert.match(await page.locator('#pilot .mode').textContent(), /録画中/);
  const advance = () => page.evaluate(() => window.heianAI.chunk());
  await page.keyboard.press('Space');
  assert.equal(await page.getByRole('button', { name: '再開' }).count(), 1);
  await page.keyboard.press('Space');
  await page.getByRole('button', { name: '一時停止' }).click();
  const paused = await advance();
  assert.equal(paused.frames, 0);
  assert.deepEqual(paused.capture.samples, []);
  assert.equal(paused.capture.lines, '');
  await page.getByRole('button', { name: '再開' }).click();
  const normal = await advance();
  assert.ok(normal.frames > 0 && normal.frames < 130);
  const rate = page.getByRole('button', { name: '4倍' });
  await rate.click();
  assert.equal(await rate.getAttribute('aria-pressed'), 'true');
  await page.getByRole('button', { name: '最速' }).click();
  assert.equal(await rate.getAttribute('aria-pressed'), 'false');
  const fast = await advance();
  assert.equal(fast.frames, 130);
  assert.equal(fast.reason, 'frames');
  assert.equal(normal.capture.samples.length + fast.capture.samples.length, Math.floor(130 / 7));
  assert.doesNotMatch(await page.locator('#pilot .mode').textContent(), /録画中/);
  await page.getByRole('button', { name: '終了', exact: true }).click();
  assert.equal(await page.evaluate(() => window.heianAI.finished()), true);
  await openGame(page, script, { ...options, headless: false, speed: '1', strategy: 'wait' });
  assert.match(await page.locator('#pilot .mode').textContent(), /定位置/);
  await page.getByRole('button', { name: '終了', exact: true }).click();
  const stopped = await advance();
  assert.equal(stopped.reason, 'stopped');
  assert.equal(stopped.frames, 0);
  assert.deepEqual(errors, []);
  console.log('速度変更、一時停止、再開、フレーム上限、終了を確認しました。');
} finally {
  await browser.close();
}
