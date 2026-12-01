export interface EpochToken<Channel extends string = string> {
  readonly channel: Channel;
  readonly epoch: number;
}

export type EpochRunResult<T> =
  | { readonly stale: false; readonly value: T }
  | { readonly stale: true };

/**
 * 单调递增异步 Epoch 守卫：
 * 用于快速连续切换歌单、专辑、歌手、歌曲、封面与歌词时，
 * 严格丢弃已过期异步任务的返回结果，杜绝乱序串台。
 */
export class AsyncEpochGuard<Channel extends string = string> {
  private readonly epochs = new Map<Channel, number>();

  public current(channel: Channel): number {
    return this.epochs.get(channel) ?? 0;
  }

  public begin(channel: Channel): EpochToken<Channel> {
    const next = this.current(channel) + 1;
    this.epochs.set(channel, next);
    return { channel, epoch: next };
  }

  public isCurrent(token: EpochToken<Channel>): boolean {
    return this.current(token.channel) === token.epoch;
  }

  public invalidate(channel: Channel): number {
    const next = this.current(channel) + 1;
    this.epochs.set(channel, next);
    return next;
  }

  public async runLatest<T>(
    channel: Channel,
    task: (isStillCurrent: () => boolean) => Promise<T>,
  ): Promise<EpochRunResult<T>> {
    const token = this.begin(channel);
    const isStillCurrent = (): boolean => this.isCurrent(token);
    const value = await task(isStillCurrent);
    if (!isStillCurrent()) {
      return { stale: true };
    }
    return { stale: false, value };
  }
}
