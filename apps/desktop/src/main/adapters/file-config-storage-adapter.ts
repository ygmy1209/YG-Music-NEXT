import { existsSync } from 'node:fs';
import { mkdir, open, readFile, rename, rm } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import type { ConfigStoragePort } from '@yg-music/core';

export interface FileConfigStorageOptions {
  readonly configDir: string;
  readonly primaryFileName?: string;
  readonly backupFileName?: string;
}

/**
 * 真实磁盘原子双备份配置存储适配器（Write-Ahead Temp + fsync + Atomic Rename）：
 * - 写入流程：先写同目录临时文件 -> 显式 fsync 刷盘 -> 原子 rename 覆盖目标文件；
 * - 即使在断电或进程异常崩溃场景下，也不会出现半截写入导致主/备同时损坏。
 */
export class FileConfigStorageAdapter implements ConfigStoragePort {
  public readonly primaryPath: string;
  public readonly backupPath: string;

  private writeSeq = 0;

  public constructor(options: FileConfigStorageOptions) {
    const primaryName = options.primaryFileName ?? 'config.json';
    const backupName = options.backupFileName ?? `${primaryName}.bak`;
    this.primaryPath = join(options.configDir, primaryName);
    this.backupPath = join(options.configDir, backupName);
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

  private async readIfExists(targetPath: string): Promise<string | null> {
    if (!existsSync(targetPath)) {
      return null;
    }
    try {
      return await readFile(targetPath, 'utf8');
    } catch (error) {
      if (isEnoentError(error)) {
        return null;
      }
      throw error;
    }
  }

  private async writeAtomic(targetPath: string, content: string): Promise<void> {
    await mkdir(dirname(targetPath), { recursive: true });
    this.writeSeq += 1;
    const tempPath = `${targetPath}.${process.pid}.${Date.now()}.${this.writeSeq}.tmp`;

    const handle = await open(tempPath, 'w');
    try {
      await handle.writeFile(content, 'utf8');
      await handle.sync();
    } catch (error) {
      await handle.close().catch(() => {});
      await rm(tempPath, { force: true }).catch(() => {});
      throw error;
    }
    await handle.close();

    try {
      await rename(tempPath, targetPath);
    } catch (error) {
      await rm(tempPath, { force: true }).catch(() => {});
      throw error;
    }
  }
}

function isEnoentError(error: unknown): boolean {
  return (
    typeof error === 'object' &&
    error !== null &&
    'code' in error &&
    (error as { code?: unknown }).code === 'ENOENT'
  );
}
