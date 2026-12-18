import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { mkdtemp, readdir, rm, appendFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import { verifyRecord } from '../src/verify.js';

const run = promisify(execFile);
const play = fileURLToPath(new URL('../play.js', import.meta.url));
const verify = fileURLToPath(new URL('../scripts/verify.js', import.meta.url));
const tmp = await mkdtemp(join(tmpdir(), 'heian-video-'));
const folder = join(tmp, 'runs');

async function checkMovie(file, summary) {
  const { stdout } = await run('ffprobe', [
    '-v', 'error', '-count_frames', '-show_entries',
    'stream=codec_name,r_frame_rate,nb_read_frames,start_time', '-of', 'json', file,
  ]);
  const { streams } = JSON.parse(stdout);
  assert.equal(streams.length, 1);
  assert.equal(streams[0].codec_name, 'h264');
  assert.equal(streams[0].r_frame_rate, '60/1');
  assert.equal(Number(streams[0].start_time), 0);
  assert.equal(Number(streams[0].nb_read_frames), summary.evidence.video.frames);
}

try {
  const runGame = args => run(process.execPath, [play, '--headless', ...args], { cwd: tmp, timeout: 60000 });
  const full = await runGame(['--target', '1200', '--frames', '18000']);
  const fast = await runGame(['--record-speed', '7', '--frames', '152', '--games', '2']);
  const digests = (full.stdout + fast.stdout).match(/[a-f0-9]{64}/g);
  const directories = (await readdir(folder)).sort();
  assert.equal(directories.length, 3);
  assert.equal(digests.length, 3);
  for (const [i, name] of directories.entries()) {
    const directory = join(folder, name);
    assert.deepEqual((await readdir(directory)).sort(), ['play.json', 'play.jsonl', 'play.mp4', 'play.png', 'play.sha256']);
    const { result } = await verifyRecord(join(directory, 'play.json'), digests[i]);
    if (i === 0) {
      assert.equal(result.reason, 'target');
      assert.ok(result.score >= 1200);
      assert.equal(result.evidence.video.speed, 1);
      assert.equal(result.evidence.video.frames, result.frames + 1);
    } else {
      assert.equal(result.reason, 'frames');
      assert.equal(result.frames, 152);
      assert.equal(result.evidence.video.frames, 23);
    }
    await checkMovie(join(directory, result.evidence.video.file), result);
  }
  const latest = await run(process.execPath, [verify], { cwd: tmp });
  assert.ok(latest.stdout.includes(digests.at(-1)));
  const last = join(folder, directories.at(-1));
  await appendFile(join(last, 'play.mp4'), 'changed');
  await assert.rejects(verifyRecord(join(last, 'play.json')), /ハッシュ値/);

  await runGame(['--no-record', '--frames', '10']);
  const withoutVideo = join(folder, (await readdir(folder)).sort().at(-1));
  assert.deepEqual((await readdir(withoutVideo)).sort(), ['play.json', 'play.jsonl', 'play.png', 'play.sha256']);
  const { result } = await verifyRecord(join(withoutVideo, 'play.json'));
  assert.equal(result.evidence.video, undefined);
  console.log('自動録画、7倍速、最終フレーム、プレイ別の保存、動画の変更検出、録画の無効化を確認しました。');
} finally {
  await rm(tmp, { recursive: true });
}
