import { mkdir, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { createDefaultAppConfig } from '@yg-music/shared';
import { describe, expect, it } from 'vitest';
import { ConfigManager } from '../src/services/config-manager.ts';
import { FakeClock } from '../src/testing/fakes/fake-clock.ts';
import { FakeConfigStorage } from '../src/testing/fakes/fake-config-storage.ts';
import { TMP_FIXTURES_ROOT, TmpFileConfigStorage } from './helpers/tmp-fixtures.ts';

describe('ConfigManager (DI & Corruption Recovery)', () => {
  it('initializes defaults when both primary and backup are missing', async () => {
    const clock = new FakeClock(10_000);
    const storage = new FakeConfigStorage();
    const manager = new ConfigManager({ storage, clock });

    const state = await manager.load();
    expect(state.loaded).toBe(true);
    expect(state.recoveryStatus).toBe('initialized');
    expect(state.config.general.themeId).toBe('cyan-mist');
    expect(storage.primaryWriteCount).toBe(1);
    expect(storage.backupWriteCount).toBe(1);
  });

  it('recovers automatically from valid backup when primary JSON is corrupted', async () => {
    const clock = new FakeClock(20_000);
    const backupConfig = createDefaultAppConfig(15_000);
    const customizedBackup = {
      ...backupConfig,
      general: {
        ...backupConfig.general,
        enableAnimations: false,
        windowSizePreset: 'xl' as const,
      },
      checkpoint: {
        ...backupConfig.checkpoint,
        volume: 42,
        positionMs: 91_500,
      },
    };

    const storage = new FakeConfigStorage({
      primaryRaw: '{ invalid json truncated...',
      backupRaw: JSON.stringify(customizedBackup),
    });
    const manager = new ConfigManager({ storage, clock });

    const state = await manager.load();
    expect(state.recoveryStatus).toBe('recovered-from-backup');
    expect(state.config.general.enableAnimations).toBe(false);
    expect(state.config.general.windowSizePreset).toBe('xl');
    expect(state.config.checkpoint.volume).toBe(42);
    expect(state.config.checkpoint.positionMs).toBe(91_500);
    expect(storage.primaryWriteCount).toBe(1);
  });

  it('resets safely to defaults when both primary and backup are schema-invalid', async () => {
    const clock = new FakeClock(30_000);
    const storage = new FakeConfigStorage({
      primaryRaw: '{"schemaVersion": 999}',
      backupRaw: 'not-even-json',
    });
    const manager = new ConfigManager({ storage, clock });

    const state = await manager.load();
    expect(state.recoveryStatus).toBe('reset-to-defaults');
    expect(state.config.schemaVersion).toBe(1);
    expect(state.config.checkpoint.volume).toBe(80);
  });

  it('throttles progress checkpoint saves to 5s and flushes immediately on pause/track-switch', async () => {
    const clock = new FakeClock(1_000);
    const storage = new FakeConfigStorage();
    const manager = new ConfigManager({ storage, clock, checkpointThrottleMs: 5_000 });
    await manager.load();

    const baselineWrites = storage.primaryWriteCount;

    // 连续进度更新应被节流，5 秒内不落盘
    await manager.updateCheckpoint({ positionMs: 1_000 }, { immediate: false });
    clock.advanceBy(2_000);
    await manager.updateCheckpoint({ positionMs: 3_000 }, { immediate: false });
    clock.advanceBy(2_999);
    expect(storage.primaryWriteCount).toBe(baselineWrites);

    // 到达 5000ms 时落盘最新进度
    clock.advanceBy(1);
    await manager.flush();
    expect(storage.primaryWriteCount).toBe(baselineWrites + 1);
    expect(manager.getConfig().checkpoint.positionMs).toBe(3_000);

    // 发生暂停/切歌时立即落盘，取消未到期节流定时器
    await manager.updateCheckpoint({ positionMs: 4_500 }, { immediate: false });
    await manager.updateCheckpoint(
      { positionMs: 4_780, playMode: 'single-loop' },
      { immediate: true },
    );
    expect(storage.primaryWriteCount).toBe(baselineWrites + 2);
    expect(clock.pendingTimerCount()).toBe(0);
    expect(manager.getConfig().checkpoint.playMode).toBe('single-loop');
  });

  it('recovers corrupted config file from real disk backup inside /tmp/test-fixtures', async () => {
    const sandboxDir = join(TMP_FIXTURES_ROOT, 'config-recovery-case');
    await rm(sandboxDir, { recursive: true, force: true });
    await mkdir(sandboxDir, { recursive: true });

    const validConfig = createDefaultAppConfig(50_000);
    const validWithCustomVolume = {
      ...validConfig,
      checkpoint: { ...validConfig.checkpoint, volume: 63 },
    };

    await writeFile(join(sandboxDir, 'config.json'), '{"schemaVersion":1,"broken":', 'utf8');
    await writeFile(
      join(sandboxDir, 'config.json.bak'),
      JSON.stringify(validWithCustomVolume),
      'utf8',
    );

    const diskStorage = new TmpFileConfigStorage(sandboxDir);
    const manager = new ConfigManager({ storage: diskStorage, clock: new FakeClock(60_000) });

    const state = await manager.load();
    expect(state.recoveryStatus).toBe('recovered-from-backup');
    expect(state.config.checkpoint.volume).toBe(63);

    // 验证损坏的主文件已被合法配置原子修复
    const repairedPrimary = await diskStorage.readPrimaryRaw();
    expect(repairedPrimary).not.toBeNull();
    expect(repairedPrimary).toContain('"volume": 63');
  });
});
