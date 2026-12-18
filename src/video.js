import { execFile, spawn } from 'node:child_process';
import { rename } from 'node:fs/promises';
import { promisify } from 'node:util';

export const FPS = 60;

// The regular log and the still image require no video encoder.
export async function checkEncoder() {
  const encoders = await promisify(execFile)('ffmpeg', ['-hide_banner', '-encoders']).catch(() => null);
  if (!encoders || !/\blibx264\b/.test(encoders.stdout)) {
    throw new Error('録画には libx264 対応の FFmpeg が必要です。動画を省略するには --no-record を指定してください。');
  }
}

// The input is a sequence of actual PNGs from the browser. Frame timing
// follows the game clock even when headless execution outruns the display.
export class Video {
  constructor(path) {
    this.path = path;
    this.frames = 0;
    this.errors = '';
    this.process = spawn('ffmpeg', [
      '-hide_banner', '-loglevel', 'error', '-nostdin', '-n',
      '-f', 'image2pipe', '-framerate', String(FPS), '-c:v', 'png', '-i', 'pipe:0',
      '-an', '-c:v', 'libx264', '-threads', '2', '-preset', 'veryfast', '-crf', '15',
      '-pix_fmt', 'yuv420p', '-g', '120', '-bf', '0',
      '-movflags', '+frag_keyframe+empty_moov+default_base_moof', '-f', 'mp4', path + '.part',
    ], {
      stdio: ['pipe', 'ignore', 'pipe'], windowsHide: true,
      // Ctrl+C should stop the game and allow the encoder to flush its tail.
      detached: process.platform !== 'win32',
    });
    const remember = e => { this.errors = (this.errors + e).slice(-1500); };
    this.process.stderr.on('data', remember);
    this.process.stdin.on('error', remember);
    this.process.on('error', remember);
    this.closed = new Promise(resolve => this.process.once('close', resolve));
  }

  async write(pictures) {
    if (!pictures.length) return;
    const data = Buffer.concat(pictures.map(png => Buffer.from(png, 'base64')));
    // Await the write to bound the backlog, including at maximum speed.
    await new Promise((resolve, reject) => {
      this.process.stdin.write(data, error => error ? reject(error) : resolve());
    });
    this.frames += pictures.length;
  }

  async finish(last) {
    let failure;
    if (last) {
      try { await this.write([last]); } catch (error) { failure = error; }
    }
    this.process.stdin.end();
    if (await this.closed !== 0) throw new Error('録画に失敗しました。' + this.errors.trim());
    if (failure) throw failure;
    await rename(this.path + '.part', this.path);
    this.committed = true;
  }
}
