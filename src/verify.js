import { createReadStream } from 'node:fs';
import { readFile } from 'node:fs/promises';
import { basename } from 'node:path';
import { createInterface } from 'node:readline';
import { isDeepStrictEqual } from 'node:util';
import { checksums, sha256 } from './record.js';
import { FPS } from './video.js';

function valid(condition, message) {
  if (!condition) throw new Error(message);
}

const count = n => Number.isSafeInteger(n) && n >= 0;
const directions = ['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown'];

// Read the timeline as a stream even for runs with millions of frames.
async function verifyTimeline(path, result) {
  let frame = -1, inputs = 0, score = 0, kills = 0, events = 0, stage, lives;
  let ended = false;
  const lines = createInterface({ input: createReadStream(path), crlfDelay: Infinity });
  for await (const line of lines) {
    const row = JSON.parse(line);
    valid(!ended && count(row.frame) && row.frame >= frame && row.frame <= result.frames,
      '記録のフレーム順が不正です。');
    valid(frame < 0 ? row.type === 'start' && row.frame === 0 : row.type !== 'start',
      '開始記録が不正です。');
    if (row.type === 'input') {
      const { keys, from } = row;
      valid(row.frame > frame && row.stage === stage && Array.isArray(from) && from.length === 2 &&
        from.every(count) && Array.isArray(keys) && directions.includes(keys[0]) &&
        (keys.length === 1 || (keys.length === 2 && ['KeyX', 'KeyZ'].includes(keys[1]))),
        `第${row.frame}フレームの操作記録が不正です。`);
      inputs++;
    } else {
      if (row.type === 'score') {
        valid(count(row.delta) && row.delta > 0, '加点の記録が不正です。');
        score += row.delta;
        kills++;
      } else if (row.type === 'end') {
        ended = true;
        valid(row.frame === result.frames && row.reason === result.reason && row.ended === result.ended &&
          row.stage === stage && row.lives === lives &&
          ['score', 'kills', 'stage', 'stageFrame', 'lives'].every(key => row[key] === result[key]),
          '終了記録と集計が一致しません。');
      } else {
        valid(['start', 'stage', 'life', 'swarm'].includes(row.type) &&
          isDeepStrictEqual(row, result.events[events++]), '面や残機の推移と集計が一致しません。');
        stage = row.stage;
        lives = row.lives;
      }
      valid(row.score === score && row.kills === kills, `第${row.frame}フレームまでの加点と集計が一致しません。`);
    }
    frame = row.frame;
  }
  valid(ended && events === result.events.length && inputs === result.evidence.inputs,
    '終了記録、イベント数、操作回数のいずれかが集計と一致しません。');
}

export async function verifyRecord(file, expectedDigest) {
  valid(file.endsWith('.json'), 'プレイ結果の .json ファイルを指定してください。');
  const json = await readFile(file);
  const result = JSON.parse(json);
  const { evidence, options } = result;
  valid(evidence?.complete === true && result.ended && ['frames', 'target', 'gameOver', 'stopped'].includes(result.reason),
    '証跡を保存して終了した記録が必要です。旧形式の記録や途中経過は検証できません。');
  valid(count(result.frames) && Array.isArray(result.events) && options &&
    /^[a-f0-9]{64}$/.test(result.driverSha256), '集計の形式が不正です。');
  if (result.reason === 'target') {
    valid(count(options.target) && options.target > 0 && result.score >= options.target, '目標得点の終了条件を満たしていません。');
  }
  if (result.reason === 'frames') {
    valid(options.frames > 0 && result.frames === options.frames, 'フレーム数の終了条件を満たしていません。');
  }
  const base = file.slice(0, -5);
  const name = basename(base);
  // Derive all paths locally, regardless of the contents of the input file.
  valid(evidence.timeline === name + '.jsonl' && evidence.screenshot === name + '.png' &&
    evidence.checksums === name + '.sha256' && !!options.record === !!evidence.video,
    '集計に記載されたファイル名または録画設定が一致しません。');
  if (evidence.video) {
    const { file: movie, speed, frames, fps } = evidence.video;
    valid(movie === name + '.mp4' && fps === FPS && count(speed) && speed > 0 &&
      speed === options.recordSpeed && frames === 1 + Math.ceil(result.frames / speed),
      '録画の設定とフレーム数が一致しません。');
  }
  const manifest = await readFile(base + '.sha256', 'utf8');
  const digest = sha256(manifest);
  if (expectedDigest !== undefined) valid(digest === expectedDigest, '保存時のハッシュ値と一致しません。');
  valid(manifest === await checksums(file, json, !!evidence.video), '保存したファイルのハッシュ値が一致しません。');
  await verifyTimeline(base + '.jsonl', result);
  return { result, digest };
}
