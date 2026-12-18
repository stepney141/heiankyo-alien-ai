import { mkdir } from 'node:fs/promises';
import { join } from 'node:path';
import { parseArgs } from 'node:util';
import { launch, openGame, bundle } from './src/browser.js';
import { RunRecord, sha256 } from './src/record.js';
import { checkEncoder } from './src/video.js';

function parse() {
  const { values } = parseArgs({
    options: {
      headless: { type: 'boolean' }, speed: { type: 'string' },
      frames: { type: 'string' }, target: { type: 'string' },
      record: { type: 'boolean' }, 'no-record': { type: 'boolean' }, 'record-speed': { type: 'string' },
      games: { type: 'string', default: '1' }, strategy: { type: 'string', default: 'center' },
      help: { type: 'boolean', short: 'h' },
    },
  });
  if (values.help) {
    console.log(`npm start -- [オプション]
  --headless             画面を開かずに実行する（既定は最速）
  --speed 1|4|max        等速、4倍、最速を選ぶ
  --target 点数          指定した得点以上で止める
  --frames フレーム数    1プレイの長さに上限を設ける
  --games 回数           指定回数だけプレイする
  --record               動画を保存する（既定は等速で録画）
  --no-record            動画の保存を省略する
  --record-speed 倍率    指定した正の整数倍で再生する動画を保存する
  --strategy 戦法        center（中央寄り、既定）、hunt（先回り）、wait（定位置で待機）を選ぶ

1プレイごとに runs/ にディレクトリを作り、play.json と play.mp4 などを保存します。
録画には libx264 対応の FFmpeg が必要です。
npm run verify で最新の記録を検証できます。`);
    return;
  }
  for (const key of ['frames', 'target', 'games', 'record-speed']) {
    if (values[key] === undefined) continue;
    if (!/^[1-9]\d*$/.test(values[key]) || !Number.isSafeInteger(+values[key])) {
      throw new Error(`--${key} には正の整数を指定してください。`);
    }
    values[key] = Number(values[key]);
  }
  if (values['no-record'] && (values.record || values['record-speed'] !== undefined)) {
    throw new Error('--no-record は --record や --record-speed と併用できません。');
  }
  values.record = !values['no-record'];
  values.recordSpeed = values['record-speed'] ?? 1;
  delete values['no-record'];
  delete values['record-speed'];
  const noDisplay = process.platform === 'linux' && !process.env.DISPLAY && !process.env.WAYLAND_DISPLAY;
  if (noDisplay && !values.headless) {
    console.log('画面を利用できないため、ブラウザを非表示で実行します。Ctrl+C で停止できます。');
  }
  values.headless ??= noDisplay;
  values.speed ??= values.headless ? 'max' : '1';
  if (!['1', '4', 'max'].includes(values.speed)) throw new Error('--speed は 1、4、max から選んでください。');
  if (!['hunt', 'center', 'wait'].includes(values.strategy)) throw new Error('--strategy は hunt、center、wait から選んでください。');
  return values;
}

const reasons = { target: '目標達成', frames: '計測終了', stopped: '手動停止', gameOver: 'ゲーム終了' };
const format = n => n.toLocaleString('ja-JP');

function printScore(state) {
  console.log(`第${state.stage}面　${format(state.score)}点　残機${state.lives}　撃退${format(state.kills)}匹　${reasons[state.reason] || ''}`);
}

async function play(page, script, options, log, interrupted) {
  let savedAt = 0;
  try {
    while (!interrupted()) {
      const next = log.state
        ? page.evaluate(() => window.heianAI.chunk())
        : openGame(page, script, options);
      const update = await next.catch(error => {
        if (!interrupted()) throw error;
      });
      if (!update) break;
      await log.append(update);
      if (update.reason || interrupted()) break;
      if (update.events.some(e => e.type !== 'stage') || Date.now() - savedAt > 10_000) {
        await log.checkpoint();
        savedAt = Date.now();
      }
      if (update.events.length) printScore(update);
    }
  } catch (error) {
    if (log.state) await log.finish('error');
    throw error;
  }
  if (!log.state) return;
  const digest = await log.finish(log.state.reason ?? 'stopped');
  printScore(log.state);
  console.log(`記録を ${log.file} に保存しました。検証用のハッシュ値は ${digest} です。`);
  if (options.record) console.log(`動画を ${log.base}.mp4 に保存しました。`);
}

async function main(options) {
  if (options.record) await checkEncoder();
  const script = await bundle();
  const driverSha256 = sha256(script);
  await mkdir('runs', { recursive: true });
  const { browser, context } = await launch(options.headless);
  let stop = false;
  let current;
  function interrupt() {
    stop = true;
    // Let an in-flight chunk finish, even if the game is paused. A hidden
    // window may not get another animation frame, so bound the wait.
    const page = current;
    if (page) setTimeout(() => page.close().catch(() => {}), 1200).unref();
  }
  const signals = ['SIGINT', 'SIGTERM'];
  for (const signal of signals) process.on(signal, interrupt);
  try {
    const scores = [];
    for (let i = 1; i <= options.games && !stop; i++) {
      const started = new Date().toISOString();
      const directory = join('runs', started.replaceAll(':', '-') + '-' + process.pid);
      await mkdir(directory);
      const path = join(directory, 'play.json');
      const page = await context.newPage();
      current = page;
      const interrupted = () => stop || page.isClosed() || !browser.isConnected();
      const log = new RunRecord(path, { started, options, driverSha256 });
      console.log(`${i}回目のプレイを開始します。記録先は ${path} です。`);
      try {
        await play(page, script, options, log, interrupted);
        if (log.state) scores.push(log.state.score);
        if (interrupted() || log.state?.reason === 'stopped') break;
        if (!options.headless && i === options.games) {
          await page.waitForFunction(() => window.heianAI.finished(), null, { timeout: 0 }).catch(error => {
            if (!interrupted()) throw error;
          });
        }
      } finally {
        current = null;
        if (!page.isClosed()) await page.close();
      }
    }
    if (scores.length > 1) {
      scores.sort((a, b) => a - b);
      const median = (scores[Math.floor(scores.length / 2)] + scores[Math.floor((scores.length - 1) / 2)]) / 2;
      console.log(`${scores.length}回の中央値は${format(median)}点、最高は${format(scores.at(-1))}点でした。`);
    }
  } finally {
    for (const signal of signals) process.off(signal, interrupt);
    await browser.close();
  }
}

try {
  const options = parse();
  if (options) await main(options);
} catch (e) {
  console.error(e.message);
  process.exitCode = 1;
}
