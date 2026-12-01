import { spawnSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import { mkdir, readFile, rename, writeFile } from 'node:fs/promises';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createDefaultAppConfig } from '@yg-music/shared';
import type { ConfigStoragePort } from '../../src/ports/index.ts';

const __dirname = dirname(fileURLToPath(import.meta.url));
export const REPO_ROOT = resolve(__dirname, '../../../..');
export const TMP_FIXTURES_ROOT = resolve(REPO_ROOT, 'tmp/test-fixtures');

export interface GeneratedFixtures {
  readonly rootDir: string;
  readonly audioWavPath: string;
  readonly videoMp4Path: string;
  readonly brokenMp3Path: string;
  readonly standardLrcPath: string;
  readonly enhancedLrcPath: string;
  readonly cueSheetPath: string;
  readonly validConfigPath: string;
  readonly corruptedConfigPath: string;
  readonly backupConfigPath: string;
}

/**
 * 构造最小合法 PCM WAV（8kHz / 16-bit / Mono / 100ms），无外部依赖。
 */
function createMinimalWavBuffer(): Buffer {
  const sampleRate = 8000;
  const numChannels = 1;
  const bitsPerSample = 16;
  const numSamples = 800; // 100ms
  const byteRate = (sampleRate * numChannels * bitsPerSample) / 8;
  const blockAlign = (numChannels * bitsPerSample) / 8;
  const dataSize = numSamples * blockAlign;
  const buffer = Buffer.alloc(44 + dataSize);

  buffer.write('RIFF', 0, 'ascii');
  buffer.writeUInt32LE(36 + dataSize, 4);
  buffer.write('WAVE', 8, 'ascii');
  buffer.write('fmt ', 12, 'ascii');
  buffer.writeUInt32LE(16, 16);
  buffer.writeUInt16LE(1, 20); // PCM
  buffer.writeUInt16LE(numChannels, 22);
  buffer.writeUInt32LE(sampleRate, 24);
  buffer.writeUInt32LE(byteRate, 28);
  buffer.writeUInt16LE(blockAlign, 32);
  buffer.writeUInt16LE(bitsPerSample, 34);
  buffer.write('data', 36, 'ascii');
  buffer.writeUInt32LE(dataSize, 40);

  return buffer;
}

async function ensureMicroVideoFixture(targetPath: string): Promise<void> {
  if (existsSync(targetPath)) {
    return;
  }

  const probe = spawnSync(
    'ffmpeg',
    [
      '-y',
      '-f',
      'lavfi',
      '-i',
      'color=c=0x102028:s=64x64:d=0.2:r=10',
      '-f',
      'lavfi',
      '-i',
      'anullsrc=r=44100:cl=mono',
      '-t',
      '0.2',
      '-c:v',
      'mpeg4',
      '-c:a',
      'aac',
      '-movflags',
      '+faststart',
      targetPath,
    ],
    { stdio: 'ignore' },
  );

  if (probe.status !== 0 || !existsSync(targetPath)) {
    // 若无 FFmpeg 环境（如极简 CI），写入合法 MP4 ftyp box 占位用于路径与元数据测试
    const ftypBox = Buffer.from([
      0x00, 0x00, 0x00, 0x18, 0x66, 0x74, 0x79, 0x70, 0x69, 0x73, 0x6f, 0x6d, 0x00, 0x00, 0x02,
      0x00, 0x69, 0x73, 0x6f, 0x6d, 0x6d, 0x70, 0x34, 0x31,
    ]);
    await writeFile(targetPath, ftypBox);
  }
}

export async function ensureTmpFixtures(): Promise<GeneratedFixtures> {
  const mediaDir = join(TMP_FIXTURES_ROOT, 'media');
  const configDir = join(TMP_FIXTURES_ROOT, 'config');
  await mkdir(mediaDir, { recursive: true });
  await mkdir(configDir, { recursive: true });

  const audioWavPath = join(mediaDir, 'sample-tone.wav');
  const videoMp4Path = join(mediaDir, 'sample-clip.mp4');
  const brokenMp3Path = join(mediaDir, 'broken-corrupted.mp3');
  const standardLrcPath = join(mediaDir, 'sample-tone.lrc');
  const enhancedLrcPath = join(mediaDir, 'sample-word.lrc');
  const cueSheetPath = join(mediaDir, 'album-image.cue');
  const validConfigPath = join(configDir, 'valid.config.json');
  const corruptedConfigPath = join(configDir, 'corrupted.config.json');
  const backupConfigPath = join(configDir, 'backup.config.json');

  await writeFile(audioWavPath, createMinimalWavBuffer());
  await ensureMicroVideoFixture(videoMp4Path);
  await writeFile(brokenMp3Path, 'NOT_A_VALID_AUDIO_STREAM_CORRUPTED_FIXTURE', 'utf8');

  await writeFile(
    standardLrcPath,
    [
      '[ti:Sample Tone]',
      '[ar:YG Fixture]',
      '[00:00.00]第一句测试歌词',
      '[00:02.50]第二句测试歌词',
    ].join('\n'),
    'utf8',
  );

  await writeFile(
    enhancedLrcPath,
    '[00:00.00]<00:00.00>摇<00:00.25>光<00:00.50>音<00:00.75>乐\n',
    'utf8',
  );

  await writeFile(
    cueSheetPath,
    [
      'PERFORMER "Fixture Ensemble"',
      'TITLE "Lossless CD Image"',
      'FILE "sample-tone.wav" WAVE',
      '  TRACK 01 AUDIO',
      '    TITLE "Overture"',
      '    INDEX 01 00:00:00',
      '  TRACK 02 AUDIO',
      '    TITLE "Finale"',
      '    INDEX 01 00:00:38',
    ].join('\n'),
    'utf8',
  );

  const validConfigJson = `${JSON.stringify(createDefaultAppConfig(1_700_000_000_000), null, 2)}\n`;
  await writeFile(validConfigPath, validConfigJson, 'utf8');
  await writeFile(backupConfigPath, validConfigJson, 'utf8');
  await writeFile(corruptedConfigPath, '{"schemaVersion": 1, "general": { BROKEN_JSON', 'utf8');

  return {
    rootDir: TMP_FIXTURES_ROOT,
    audioWavPath,
    videoMp4Path,
    brokenMp3Path,
    standardLrcPath,
    enhancedLrcPath,
    cueSheetPath,
    validConfigPath,
    corruptedConfigPath,
    backupConfigPath,
  };
}

/**
 * 面向 /tmp 沙箱磁盘的原子写入与备份实现，用于验证真实文件损坏恢复链路。
 */
export class TmpFileConfigStorage implements ConfigStoragePort {
  private readonly primaryPath: string;
  private readonly backupPath: string;

  public constructor(dir: string) {
    this.primaryPath = join(dir, 'config.json');
    this.backupPath = join(dir, 'config.json.bak');
  }

  public async readPrimaryRaw(): Promise<string | null> {
    return this.readIfExists(this.primaryPath);
  }

  public async readBackupRaw(): Promise<string | null> {
    return this.readIfExists(this.backupPath);
  }

  public async writePrimaryAtomic(content: string): Promise<void> {
    await this.writeAtomic(this.primaryPath, content);
  }

  public async writeBackupAtomic(content: string): Promise<void> {
    await this.writeAtomic(this.backupPath, content);
  }

  private async readIfExists(path: string): Promise<string | null> {
    if (!existsSync(path)) {
      return null;
    }
    return readFile(path, 'utf8');
  }

  private async writeAtomic(targetPath: string, content: string): Promise<void> {
    await mkdir(dirname(targetPath), { recursive: true });
    const tempPath = `${targetPath}.tmp`;
    await writeFile(tempPath, content, 'utf8');
    await rename(tempPath, targetPath);
  }
}
