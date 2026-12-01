import type { ClockPort, TimerHandle } from '../../ports/index.ts';

interface ScheduledTimer {
  readonly handle: TimerHandle;
  readonly dueAt: number;
  readonly callback: () => void;
}

export class FakeClock implements ClockPort {
  private currentMs: number;
  private nextHandle = 1;
  private timers = new Map<TimerHandle, ScheduledTimer>();

  public constructor(initialMs = 1_700_000_000_000) {
    this.currentMs = initialMs;
  }

  public now(): number {
    return this.currentMs;
  }

  public setTimeout(callback: () => void, delayMs: number): TimerHandle {
    const handle = this.nextHandle;
    this.nextHandle += 1;
    this.timers.set(handle, {
      handle,
      dueAt: this.currentMs + Math.max(0, delayMs),
      callback,
    });
    return handle;
  }

  public clearTimeout(handle: TimerHandle): void {
    this.timers.delete(handle);
  }

  public advanceBy(deltaMs: number): void {
    const targetMs = this.currentMs + Math.max(0, deltaMs);

    while (true) {
      let earliest: ScheduledTimer | null = null;
      for (const timer of this.timers.values()) {
        if (timer.dueAt <= targetMs) {
          if (earliest === null || timer.dueAt < earliest.dueAt) {
            earliest = timer;
          }
        }
      }

      if (earliest === null) {
        break;
      }

      this.timers.delete(earliest.handle);
      this.currentMs = earliest.dueAt;
      earliest.callback();
    }

    this.currentMs = targetMs;
  }

  public pendingTimerCount(): number {
    return this.timers.size;
  }
}
