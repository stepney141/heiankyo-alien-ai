import { existsSync } from 'node:fs';
import { readdir } from 'node:fs/promises';
import { join } from 'node:path';
import { verifyRecord } from '../src/verify.js';

async function latest() {
  const entries = await readdir('runs', { withFileTypes: true }).catch(error => {
    if (error.code === 'ENOENT') return [];
    throw error;
  });
  // Both the new directories and older flat files begin with the start time.
  const files = [];
  for (const entry of entries) {
    if (entry.isDirectory()) files.push(join('runs', entry.name, 'play.json'));
    else if (entry.isFile() && entry.name.endsWith('.json')) files.push(join('runs', entry.name));
  }
  const file = files.sort().findLast(path => existsSync(path));
  if (!file) throw new Error('runs/ にプレイ記録が見つかりません。');
  return file;
}

async function main([path, expectedDigest, ...extra]) {
  if (path === '--help' || path === '-h') {
    console.log('npm run verify -- [記録.json] [保存時のハッシュ値]\nファイルを省略すると runs/ の最新の記録を検証します。');
    return;
  }
  if (extra.length || (expectedDigest !== undefined && !/^[a-f0-9]{64}$/.test(expectedDigest))) {
    throw new Error('記録のパスに続けて、保存時のハッシュ値を64桁の16進数で指定してください。');
  }
  const file = path ?? await latest();
  const { result, digest } = await verifyRecord(file, expectedDigest);
  console.log(`${file} の検証に成功しました。`);
  console.log(`第${result.stage}面で${result.score.toLocaleString('ja-JP')}点、操作は${result.evidence.inputs.toLocaleString('ja-JP')}回です。`);
  console.log(`検証用のハッシュ値は ${digest} です。`);
}

try {
  await main(process.argv.slice(2));
} catch (error) {
  console.error('検証できませんでした。' + (error.code === 'ENOENT' ? `${error.path} が見つかりません。` : error.message));
  process.exitCode = 1;
}
