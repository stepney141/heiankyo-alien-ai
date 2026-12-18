import { createHash } from 'node:crypto';
import { createReadStream } from 'node:fs';
import { appendFile, rename, writeFile } from 'node:fs/promises';
import { basename } from 'node:path';
import { FPS, Video } from './video.js';

export const sha256 = data => createHash('sha256').update(data).digest('hex');

export async function checksums(file, json, video) {
  const base = file.slice(0, -5);
  const files = [base + '.jsonl', base + '.png'];
  if (video) files.push(base + '.mp4');
  let text = sha256(json) + '  ' + basename(file) + '\n';
  for (const path of files) {
    const hash = createHash('sha256');
    for await (const chunk of createReadStream(path)) hash.update(chunk);
    text += hash.digest('hex') + '  ' + basename(path) + '\n';
  }
  return text;
}

async function atomicWrite(path, data) {
  await writeFile(path + '.tmp', data);
  await rename(path + '.tmp', path);
}

// Keep only the latest image and the small per-stage summary in memory.
// The input stream and the optional video are written one chunk at a time.
export class RunRecord {
  constructor(file, metadata) {
    this.file = file;
    this.base = file.slice(0, -5);
    this.metadata = metadata;
    this.events = [];
    this.speed = metadata.options.recordSpeed ?? 1;
  }

  async append({ events, capture, ...state }) {
    const first = !this.state;
    if (first) await writeFile(this.base + '.jsonl', capture.lines, { flag: 'wx' });
    else if (capture.lines) await appendFile(this.base + '.jsonl', capture.lines);
    this.state = state;
    this.events.push(...events);
    this.inputs = capture.inputs;
    this.png = capture.png;
    if (first && this.metadata.options.record) {
      this.video = new Video(this.base + '.mp4');
      await this.video.write([capture.png]);
    }
    if (this.video) await this.video.write(capture.samples);
  }

  async checkpoint(ended) {
    const complete = !!ended && this.state.reason !== 'error';
    const name = basename(this.base);
    const evidence = {
      complete, inputs: this.inputs, timeline: name + '.jsonl', screenshot: name + '.png',
      checksums: complete ? name + '.sha256' : null,
    };
    if (this.video) {
      evidence.video = {
        file: name + '.mp4' + (this.video.committed ? '' : '.part'),
        fps: FPS, speed: this.speed, frames: this.video.frames,
      };
    }
    const record = { ...this.metadata, ended, ...this.state, evidence, events: this.events };
    await atomicWrite(this.base + '.png', Buffer.from(this.png, 'base64'));
    const json = JSON.stringify(record, null, 2) + '\n';
    let digest;
    if (complete) {
      const manifest = await checksums(this.file, json, !!this.video);
      await atomicWrite(this.base + '.sha256', manifest);
      digest = sha256(manifest);
    }
    // Publish the completed summary only after all other files exist.
    await atomicWrite(this.file, json);
    return digest;
  }

  async finish(reason) {
    const ended = new Date().toISOString();
    let videoError;
    if (this.video) {
      try {
        // Keep the actual final frame if it falls between sampled frames.
        await this.video.finish(this.state.frames % this.speed ? this.png : null);
      } catch (error) {
        videoError = error;
        reason = 'error';
      }
    }
    this.state.reason = reason;
    const { frames, stage, stageFrame, lives, score, kills } = this.state;
    const end = { type: 'end', frame: frames, stage, stageFrame, lives, score, kills, reason, ended };
    await appendFile(this.base + '.jsonl', JSON.stringify(end) + '\n');
    const digest = await this.checkpoint(ended);
    if (videoError) throw videoError;
    return digest;
  }
}
