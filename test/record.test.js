import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdir, mkdtemp, readFile, writeFile, rm } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { fileURLToPath } from 'node:url';
import { RunRecord, checksums } from '../src/record.js';
import { verifyRecord } from '../src/verify.js';

// One-pixel PNG, independent of the game.
const pixel = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+yWVEAAAAASUVORK5CYII=';
const start = { type: 'start', frame: 0, stage: 1, stageFrame: 0, lives: 4, score: 0, kills: 0 };
const input = { type: 'input', frame: 1, stage: 1, from: [3, 5], keys: ['ArrowLeft', 'KeyX'] };
const score = { ...start, type: 'score', frame: 1, stageFrame: 1, score: 300, kills: 1, delta: 300 };

function report(state, reason, rows) {
  const { type, frame, delta, ...rest } = state;
  return {
    version: 'test', frames: frame, ...rest, reason, events: frame ? [] : [start],
    capture: { png: pixel, samples: [], inputs: frame ? 1 : 0,
      lines: rows.map(row => JSON.stringify(row) + '\n').join('') },
  };
}

async function startRecord(file) {
  const log = new RunRecord(file, {
    started: new Date().toISOString(), options: { strategy: 'center', target: 300 }, driverSha256: 'a'.repeat(64),
  });
  await log.append(report(start, null, [start]));
  return log;
}

async function fixture(t) {
  const dir = await mkdtemp(join(tmpdir(), 'heian-record-'));
  t.after(() => rm(dir, { recursive: true }));
  const file = join(dir, 'play.json');
  return { file, dir, log: await startRecord(file) };
}

test('verify selects the latest summary across flat files and run directories', async t => {
  const cwd = await mkdtemp(join(tmpdir(), 'heian-verify-'));
  t.after(() => rm(cwd, { recursive: true }));
  const verify = fileURLToPath(new URL('../scripts/verify.js', import.meta.url));
  const latest = () => execFileSync(process.execPath, [verify], { cwd, encoding: 'utf8' });
  const runs = join(cwd, 'runs');
  const directory = join(runs, '2026-12-12T02-00-00.000Z-1');
  await mkdir(directory, { recursive: true });
  const old = await startRecord(join(runs, '2026-12-12T01-00-00.000Z-1.json'));
  const oldDigest = await old.finish('stopped');
  assert.ok(latest().includes(oldDigest));
  const current = await startRecord(join(directory, 'play.json'));
  const digest = await current.finish('stopped');
  assert.ok(latest().includes(digest));
});

test('the checkpoint is readable but cannot pass for a finished run', async t => {
  const { file, log } = await fixture(t);
  await log.checkpoint();
  const partial = JSON.parse(await readFile(file));
  assert.equal(partial.reason, null);
  assert.equal(partial.evidence.complete, false);
  await assert.rejects(verifyRecord(file));
  await log.finish('stopped');
  const result = JSON.parse(await readFile(file));
  assert.equal(result.reason, 'stopped');
  assert.equal(result.frames, 0);
  assert.equal(result.evidence.inputs, 0);
  await verifyRecord(file);
});

test('a finished record preserves the summary and records inputs and gains in order', async t => {
  const { dir, file, log } = await fixture(t);
  await log.append(report(score, 'target', [input, score]));
  const digest = await log.finish('target');
  const summary = JSON.parse(await readFile(file));
  assert.equal(summary.reason, 'target');
  assert.equal(summary.score, 300);
  assert.equal(summary.evidence.inputs, 1);
  assert.deepEqual(summary.events, [start]);
  const lines = (await readFile(join(dir, 'play.jsonl'), 'utf8')).trim().split('\n').map(s => JSON.parse(s));
  assert.deepEqual(lines.map(row => row.type), ['start', 'input', 'score', 'end']);
  assert.deepEqual(lines[1], input);
  assert.deepEqual(lines[2], score);
  assert.equal(lines.at(-1).reason, 'target');
  assert.equal(lines.at(-1).frame, summary.frames);
  assert.equal((await readFile(join(dir, 'play.png'))).toString('base64'), pixel);
  assert.match(digest, /^[a-f0-9]{64}$/);
  await verifyRecord(file, digest);
  await assert.rejects(verifyRecord(file, 'b'.repeat(64)));
});

test('the verifier rejects modified evidence and inconsistent final scores', async t => {
  const { file, dir, log } = await fixture(t);
  await log.finish('stopped');
  for (const name of ['play.png', 'play.jsonl', 'play.json', 'play.sha256']) {
    const path = join(dir, name);
    const original = await readFile(path);
    const changed = name === 'play.json' ? JSON.stringify({ ...JSON.parse(original), score: 500 }) : Buffer.concat([original, Buffer.from('\n')]);
    await writeFile(path, changed);
    await assert.rejects(verifyRecord(file));
    await writeFile(path, original);
    await verifyRecord(file);
  }
  await rm(join(dir, 'play.png'));
  await assert.rejects(verifyRecord(file), { code: 'ENOENT' });
});

test('the verifier checks the timeline even if hashes were recalculated', async t => {
  const { file, dir, log } = await fixture(t);
  await log.append(report(score, 'target', [input, score]));
  const original = await log.finish('target');
  const timeline = join(dir, 'play.jsonl');
  const rows = (await readFile(timeline, 'utf8')).trim().split('\n').map(line => JSON.parse(line));
  const end = rows.at(-1);
  for (const changed of [
    [start, { ...input, frame: 2 }, score, end],
    [start, { ...input, keys: ['KeyA'] }, score, end],
    [start, input, { ...score, delta: 100 }, end],
    [start, input, score, { ...end, lives: 0 }],
    [start, input, score],
    [start, score, end],
    [start, input, score, end, end],
  ]) {
    await writeFile(timeline, changed.map(row => JSON.stringify(row) + '\n').join(''));
    await writeFile(join(dir, 'play.sha256'), await checksums(file, await readFile(file), false));
    await assert.rejects(verifyRecord(file, original), /保存時のハッシュ値/);
    await assert.rejects(verifyRecord(file));
  }
});

test('a target or frame limit must actually have been reached', async t => {
  for (const reason of ['target', 'frames']) {
    const { file, log } = await fixture(t);
    log.metadata.options.frames = 100;
    await log.finish(reason);
    await assert.rejects(verifyRecord(file), /終了条件/);
  }
});

test('an error leaves the latest state readable without claiming a complete run', async t => {
  const { file, log } = await fixture(t);
  await log.append(report(score, null, [input, score]));
  assert.equal(await log.finish('error'), undefined);
  const record = JSON.parse(await readFile(file));
  assert.equal(record.reason, 'error');
  assert.equal(record.score, 300);
  assert.equal(record.evidence.complete, false);
  assert.equal(record.evidence.checksums, null);
  await assert.rejects(verifyRecord(file), /途中経過/);
});

test('the verifier explains why older summaries have no matching evidence', async t => {
  const { file } = await fixture(t);
  await writeFile(file, JSON.stringify({ score: 300, reason: 'target' }));
  await assert.rejects(verifyRecord(file), /旧形式/);
});
