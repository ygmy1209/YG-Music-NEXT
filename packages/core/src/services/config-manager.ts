import {
  type AppConfig,
  AppConfigSchema,
  createDefaultAppConfig,
  type PlaybackCheckpoint,
} from '@yg-music/shared';
import { createStore, type StoreApi } from 'zustand/vanilla';
import type { ClockPort, ConfigStoragePort, TimerHandle } from '../ports/index.ts';

export type ConfigRecoveryStatus =
  | 'ok'
  | 'initialized'
  | 'recovered-from-backup'
  | 'reset-to-defaults';

export interface ConfigManagerState {
  readonly loaded: boolean;
  readonly config: AppConfig;
  readonly recoveryStatus: ConfigRecoveryStatus;
}

export interface ConfigManagerOptions {
  readonly storage: ConfigStoragePort;
  readonly clock: ClockPort;
  /** 进度与音量拖动节流间隔，默认 5000ms */
  readonly checkpointThrottleMs?: number;
}

export interface UpdateCheckpointOptions {
  /** 暂停、切歌、切播放模式、切媒体筛选时为 true，立即落盘不等待节流 */
  readonly immediate: boolean;
}

function parseRawConfig(raw: string | null): AppConfig | null {
  if (raw === null || raw.trim().length === 0) {
    return null;
  }
  try {
    const parsedJson: unknown = JSON.parse(raw);
    const result = AppConfigSchema.safeParse(parsedJson);
    return result.success ? result.data : null;
  } catch {
    return null;
  }
}

export class ConfigManager {
  public readonly store: StoreApi<ConfigManagerState>;

  private readonly storage: ConfigStoragePort;
  private readonly clock: ClockPort;
  private readonly checkpointThrottleMs: number;
  private throttleTimer: TimerHandle | null = null;
  private dirty = false;
  private persistChain: Promise<void> = Promise.resolve();

  public constructor(options: ConfigManagerOptions) {
    this.storage = options.storage;
    this.clock = options.clock;
    this.checkpointThrottleMs = options.checkpointThrottleMs ?? 5_000;

    this.store = createStore<ConfigManagerState>(() => ({
      loaded: false,
      config: createDefaultAppConfig(this.clock.now()),
      recoveryStatus: 'ok',
    }));
  }

  public getConfig(): AppConfig {
    return this.store.getState().config;
  }

  /**
   * 启动加载配置：
   * 1. 主文件有效 -> 正常加载并确保备份存在；
   * 2. 主文件损坏 -> 自动从 .bak 恢复并原子重写主文件；
   * 3. 均不存在 -> 初始化默认配置；
   * 4. 均损坏 -> 安全回退默认配置不崩溃。
   */
  public async load(): Promise<ConfigManagerState> {
    const primaryRaw = await this.storage.readPrimaryRaw();
    const primaryParsed = parseRawConfig(primaryRaw);

    if (primaryParsed !== null) {
      const backupRaw = await this.storage.readBackupRaw();
      if (parseRawConfig(backupRaw) === null) {
        await this.storage.writeBackupAtomic(this.serialize(primaryParsed));
      }
      const nextState: ConfigManagerState = {
        loaded: true,
        config: primaryParsed,
        recoveryStatus: 'ok',
      };
      this.store.setState(nextState);
      return nextState;
    }

    const backupRaw = await this.storage.readBackupRaw();
    const backupParsed = parseRawConfig(backupRaw);

    if (backupParsed !== null) {
      await this.storage.writePrimaryAtomic(this.serialize(backupParsed));
      const nextState: ConfigManagerState = {
        loaded: true,
        config: backupParsed,
        recoveryStatus: 'recovered-from-backup',
      };
      this.store.setState(nextState);
      return nextState;
    }

    const fallbackConfig = createDefaultAppConfig(this.clock.now());
    const serialized = this.serialize(fallbackConfig);
    await this.storage.writePrimaryAtomic(serialized);
    await this.storage.writeBackupAtomic(serialized);

    const recoveryStatus: ConfigRecoveryStatus =
      primaryRaw === null && backupRaw === null ? 'initialized' : 'reset-to-defaults';

    const nextState: ConfigManagerState = {
      loaded: true,
      config: fallbackConfig,
      recoveryStatus,
    };
    this.store.setState(nextState);
    return nextState;
  }

  /**
   * 常规设置修改即时生效并立即原子持久化。
   */
  public async updateConfig(updater: (current: AppConfig) => AppConfig): Promise<AppConfig> {
    const candidate = updater(this.store.getState().config);
    const validated = AppConfigSchema.parse(candidate);
    this.store.setState({ config: validated });
    this.cancelThrottleTimer();
    this.dirty = false;
    await this.enqueuePersist(validated);
    return validated;
  }

  /**
   * 播放断点更新：支持 5 秒节流保存或关键事件立即落盘。
   */
  public async updateCheckpoint(
    patch: Partial<Omit<PlaybackCheckpoint, 'updatedAt'>>,
    options: UpdateCheckpointOptions,
  ): Promise<AppConfig> {
    const current = this.store.getState().config;
    const nextConfig: AppConfig = AppConfigSchema.parse({
      ...current,
      checkpoint: {
        ...current.checkpoint,
        ...patch,
        updatedAt: this.clock.now(),
      },
    });

    this.store.setState({ config: nextConfig });

    if (options.immediate) {
      this.cancelThrottleTimer();
      this.dirty = false;
      await this.enqueuePersist(nextConfig);
      return nextConfig;
    }

    this.dirty = true;
    if (this.throttleTimer === null) {
      this.throttleTimer = this.clock.setTimeout(() => {
        this.throttleTimer = null;
        if (!this.dirty) {
          return;
        }
        this.dirty = false;
        void this.enqueuePersist(this.store.getState().config);
      }, this.checkpointThrottleMs);
    }

    return nextConfig;
  }

  public async flush(): Promise<void> {
    this.cancelThrottleTimer();
    if (this.dirty) {
      this.dirty = false;
      await this.enqueuePersist(this.store.getState().config);
      return;
    }
    await this.persistChain;
  }

  public dispose(): void {
    this.cancelThrottleTimer();
  }

  private cancelThrottleTimer(): void {
    if (this.throttleTimer !== null) {
      this.clock.clearTimeout(this.throttleTimer);
      this.throttleTimer = null;
    }
  }

  private enqueuePersist(config: AppConfig): Promise<void> {
    const serialized = this.serialize(config);
    this.persistChain = this.persistChain.then(async () => {
      await this.storage.writePrimaryAtomic(serialized);
      await this.storage.writeBackupAtomic(serialized);
    });
    return this.persistChain;
  }

  private serialize(config: AppConfig): string {
    return `${JSON.stringify(config, null, 2)}\n`;
  }
}
