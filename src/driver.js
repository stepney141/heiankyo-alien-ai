import { makeBoard } from './board.js';
import { createAgent } from './agent.js';
import { stationary } from './stationary.js';
import { keysFor, observe, press, readBoard } from './game.js';
import { panel } from './panel.js';

function start({ strategy, speed, headless, frames, target, record, recordSpeed = 1 }) {
  const host = window.HeianBrowserHost;
  const m = window.Module;
  const params = new URLSearchParams(location.search);
  if (!host?.isPaused() || !host.isRunning() || params.get('local') !== '1' ||
      params.get('room') !== 'simple-1' || host.lockstepStatus()?.enabled ||
      m._HeianCanvasPlayerCount() !== 1) {
    throw new Error('1人用のローカルゲームを確認できません。操作を中止します。');
  }

  function setup() {
    const board = makeBoard(readBoard(m));
    return strategy === 'wait' ? stationary(board) : createAgent(board, { favorCenter: strategy === 'center' });
  }
  let bot = setup();
  let s = observe(m);
  let ticks = 0;
  let kills = 0;
  let previousTime = -1;
  let lastAction = null;
  let reason = null;
  let lastScore = 0;
  let stalled = 0;
  const events = [];
  const canvas = document.querySelector('#heian-canvas');
  const png = () => canvas.toDataURL('image/png').split(',')[1];
  let inputs = 0;
  let lines = '';
  const samples = [];
  const width = m._HeianCanvasMapWidth();
  const controls = { speed, paused: false, stop: false };
  const view = headless ? null : panel(controls, strategy, record ? recordSpeed : null);
  const version = document.querySelector('#app-version')?.textContent;
  const status = document.querySelector('#module-status');

  function event(type, extra) {
    const row = { type, frame: ticks, stage: s.stage, stageFrame: s.time, lives: s.lives, score: s.score, kills, ...extra };
    lines += JSON.stringify(row) + '\n';
    // Preserve the original summary format. Frequent events go only to the timeline.
    if (type !== 'score') events.push(row);
  }

  function advance() {
    let action;
    if (!s.busy && s.enabled && s.time !== previousTime && s.enemies.length) {
      action = bot.choose(s);
      lastAction = action;
    }
    previousTime = s.time;
    const release = action ? press(action) : null;
    try {
      host.stepFrame();
    } finally {
      release?.();
    }
    ticks++;
    const prev = s;
    s = observe(m);
    if (action) {
      inputs++;
      lines += JSON.stringify({
        type: 'input', frame: ticks, stage: prev.stage,
        from: [prev.player % width, Math.floor(prev.player / width)], keys: keysFor(action),
      }) + '\n';
    }
    if (s.score > prev.score) {
      kills++;
      lastScore = s.score - prev.score;
      event('score', { delta: lastScore });
    }
    if (s.stage !== prev.stage || s.lives !== prev.lives) {
      // Do not leave pending key taps during respawn or a stage introduction.
      previousTime = s.time;
      event(s.stage !== prev.stage ? 'stage' : 'life');
      bot = setup();
      lastAction = null;
    }
    if (s.swarm && !prev.swarm) event('swarm');
    if (record && ticks % recordSpeed === 0) samples.push(png());
    stalled = s.time === prev.time ? stalled + 1 : 0;
    if (s.lives <= 0 || status?.textContent === 'Game over') reason = 'gameOver';
    else if (target && s.score >= target) reason = 'target';
    else if (frames && ticks >= frames) reason = 'frames';
    else if (stalled > 1500) throw new Error('ゲームのフレームが進みません。');
  }

  // Run on the page so that input and observation straddle exactly one game
  // tick, even at high playback speeds or under a variable rendering load.
  let lastTime = performance.now();
  let carry = 0;
  function draw() {
    view?.update(s, { kills, lastAction, lastScore, reason });
  }
  function report() {
    // Read the game's own canvas while frame stepping is paused. The host
    // can still save this frame if the window closes during the next chunk.
    const picture = samples.length && ticks % recordSpeed === 0 ? samples.at(-1) : png();
    const capture = { inputs, lines, png: picture, samples: samples.splice(0) };
    lines = '';
    return {
      version, frames: ticks, score: s.score, stage: s.stage, lives: s.lives, kills,
      stageFrame: s.time, reason, events: events.splice(0), capture,
    };
  }
  async function chunk() {
    const startTime = performance.now();
    do {
      if (controls.stop || !host.isRunning() || !host.isPaused()) {
        reason = 'stopped';
        break;
      }
      if (headless && controls.speed === 'max') {
        for (let i = 0; i < 180 && !reason && samples.length < 60; i++) advance();
      } else {
        const now = await new Promise(requestAnimationFrame);
        const elapsed = Math.min(100, Math.max(0, now - lastTime));
        lastTime = now;
        if (!controls.paused && !controls.stop) {
          if (controls.speed === 'max') {
            const deadline = performance.now() + 12;
            do { advance(); } while (!reason && performance.now() < deadline);
          } else {
            carry += elapsed * 60 * Number(controls.speed) / 1000;
            while (carry >= 1 && !reason) {
              advance();
              carry--;
            }
          }
        }
        draw();
      }
    } while (!reason && events.length === 0 && samples.length < 60 && performance.now() - startTime < 900);
    draw();
    return report();
  }
  window.heianAI.chunk = chunk;
  window.heianAI.finished = () => controls.stop;
  draw();
  event('start');
  return report();
}

window.heianAI = { start };
