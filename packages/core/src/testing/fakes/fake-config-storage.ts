import type { ConfigStoragePort } from '../../ports/index.ts';

export class FakeConfigStorage implements ConfigStoragePort {
  public primaryRaw: string | null;
  public backupRaw: string | null;
  public primaryWriteCount = 0;
  public backupWriteCount = 0;

  public constructor(initial?: {
    readonly primaryRaw?: string | null;
    readonly backupRaw?: string | null;
  }) {
    this.primaryRaw = initial?.primaryRaw ?? null;
    this.backupRaw = initial?.backupRaw ?? null;
  }

  public async readPrimaryRaw(): Promise<string | null> {
    return this.primaryRaw;
  }

  public async readBackupRaw(): Promise<string | null> {
    return this.backupRaw;
  }

  public async writePrimaryAtomic(content: string): Promise<void> {
    this.primaryWriteCount += 1;
    this.primaryRaw = content;
  }

  public async writeBackupAtomic(content: string): Promise<void> {
    this.backupWriteCount += 1;
    this.backupRaw = content;
  }
}
