import { describe, expect, it } from 'vitest';
import { ShortcutManager } from '../src/domain/shortcut-manager.ts';
import { ConfigManager } from '../src/services/config-manager.ts';
import { FakeClock } from '../src/testing/fakes/fake-clock.ts';
import { FakeConfigStorage } from '../src/testing/fakes/fake-config-storage.ts';

async function createShortcutHarness() {
  const clock = new FakeClock(1_000);
  const storage = new FakeConfigStorage();
  const configManager = new ConfigManager({ storage, clock });
  await configManager.load();
  const manager = new ShortcutManager(configManager);
  return { configManager, manager };
}

describe('ShortcutManager (11 Actions, Recording Lock, Conflict Interception, Input Bypass, Esc Stack)', () => {
  it('dispatches default shortcuts, respects master toggle, and resets all 11 bindings', async () => {
    const { manager } = await createShortcutHarness();

    expect(await manager.handleKeyDown({ key: ' ', code: 'Space' })).toEqual({
      kind: 'triggered',
      action: 'playPause',
      keyCombo: 'Space',
    });
    expect(await manager.handleKeyDown({ key: 'f', ctrlKey: true })).toEqual({
      kind: 'triggered',
      action: 'focusSearch',
      keyCombo: 'Ctrl+F',
    });
    expect(await manager.handleKeyDown({ key: 'n' })).toEqual({
      kind: 'triggered',
      action: 'nextTrack',
      keyCombo: 'N',
    });

    // 关闭快捷键总开关 -> 普通快捷键失效
    await manager.setEnabled(false);
    expect(await manager.handleKeyDown({ key: ' ', code: 'Space' })).toEqual({
      kind: 'ignored',
      reason: 'shortcuts-disabled',
    });

    // 一键恢复默认：还原所有键位并重新启用总开关
    await manager.clearBinding('playPause');
    expect(manager.getBindings().playPause).toBeNull();
    await manager.resetToDefaults();
    expect(manager.isEnabled()).toBe(true);
    expect(manager.getBindings().playPause).toBe('Space');
  });

  it('locks global shortcuts during recording, intercepts conflicts, and supports numpad/function keys', async () => {
    const { manager } = await createShortcutHarness();

    // 进入录制态 -> 自动加锁屏蔽所有全局快捷键，单独按修饰键不提交
    manager.startRecording('quitApp');
    expect(manager.isRecording()).toBe(true);
    expect(await manager.handleKeyDown({ key: 'Control', ctrlKey: true })).toEqual({
      kind: 'ignored',
      reason: 'modifier-only',
    });
    expect(manager.isRecording()).toBe(true);

    // 录入已被 playPause 占用的 Space -> 冲突拦截、取消录制且保留原键位，不误触发播放
    const conflict = await manager.handleKeyDown({ key: ' ', code: 'Space' });
    expect(conflict).toEqual({
      kind: 'recording-conflict',
      action: 'quitApp',
      conflictingAction: 'playPause',
      keyCombo: 'Space',
    });
    expect(manager.isRecording()).toBe(false);
    expect(manager.getBindings().playPause).toBe('Space');
    expect(manager.getBindings().quitApp).toBeNull();

    // 录制期间按 Esc 或失焦 -> 取消录制并解锁
    manager.startRecording('minimizeWindow');
    expect(await manager.handleKeyDown({ key: 'Escape' })).toEqual({
      kind: 'recording-cancelled',
      action: 'minimizeWindow',
    });
    expect(manager.isRecording()).toBe(false);

    manager.startRecording('minimizeWindow');
    manager.handleRecordingBlur();
    expect(manager.isRecording()).toBe(false);

    // 录入未占用组合键（含小键盘键与功能键）-> 绑定成功并持久化
    manager.startRecording('minimizeWindow');
    expect(await manager.handleKeyDown({ key: 'm', ctrlKey: true, altKey: true })).toEqual({
      kind: 'recording-bound',
      action: 'minimizeWindow',
      keyCombo: 'Ctrl+Alt+M',
    });

    manager.startRecording('quitApp');
    expect(await manager.handleKeyDown({ key: '+', code: 'NumpadAdd' })).toEqual({
      kind: 'recording-bound',
      action: 'quitApp',
      keyCombo: 'NumpadAdd',
    });

    expect(await manager.handleKeyDown({ key: '+', code: 'NumpadAdd' })).toEqual({
      kind: 'triggered',
      action: 'quitApp',
      keyCombo: 'NumpadAdd',
    });
  });

  it('bypasses plain/Shift keys when input is focused while still allowing Ctrl/Alt combos and F1-F12', async () => {
    const { manager } = await createShortcutHarness();

    // 给 quitApp 绑定功能键 F10，给 previousTrack 保留单键 P，给 focusSearch 保留 Ctrl+F
    manager.startRecording('quitApp');
    await manager.handleKeyDown({ key: 'F10' });

    // 输入框聚焦态：单键 Space / P / 方向键 / Shift+P 自动放行打字
    expect(await manager.handleKeyDown({ key: ' ', code: 'Space', isInputFocused: true })).toEqual({
      kind: 'ignored',
      reason: 'input-focused-passthrough',
    });
    expect(await manager.handleKeyDown({ key: 'P', shiftKey: true, isInputFocused: true })).toEqual(
      {
        kind: 'ignored',
        reason: 'input-focused-passthrough',
      },
    );
    expect(await manager.handleKeyDown({ key: 'ArrowLeft', isInputFocused: true })).toEqual({
      kind: 'ignored',
      reason: 'input-focused-passthrough',
    });

    // 输入框聚焦态：带 Ctrl/Alt 的快捷键以及 F1~F12 功能键依然正常触发
    expect(await manager.handleKeyDown({ key: 'f', ctrlKey: true, isInputFocused: true })).toEqual({
      kind: 'triggered',
      action: 'focusSearch',
      keyCombo: 'Ctrl+F',
    });
    expect(await manager.handleKeyDown({ key: 'F10', isInputFocused: true })).toEqual({
      kind: 'triggered',
      action: 'quitApp',
      keyCombo: 'F10',
    });
  });

  it('resolves built-in Esc priority stack strictly one layer at a time', async () => {
    const { manager } = await createShortcutHarness();

    // 即使快捷键总开关关闭，内置 Esc 辅助键依然生效
    await manager.setEnabled(false);

    // 优先级 0：快捷键录制最高
    manager.startRecording('playPause');
    expect(
      await manager.handleKeyDown(
        { key: 'Escape' },
        { queuePanelOpen: true, contextMenuOpen: true, dropdownOpen: true },
      ),
    ).toEqual({ kind: 'recording-cancelled', action: 'playPause' });

    // 优先级 1 -> 5 逐层递减：队列面板 -> 右键菜单 -> 歌单行内编辑 -> 元数据编辑 -> 下拉框
    expect(
      await manager.handleKeyDown(
        { key: 'Escape' },
        {
          queuePanelOpen: true,
          contextMenuOpen: true,
          playlistInlineEditing: true,
          metadataEditorOpen: true,
          dropdownOpen: true,
        },
      ),
    ).toEqual({ kind: 'escape', closedLayer: 'queue-panel' });

    expect(
      await manager.handleKeyDown(
        { key: 'Escape' },
        {
          contextMenuOpen: true,
          playlistInlineEditing: true,
          metadataEditorOpen: true,
          dropdownOpen: true,
        },
      ),
    ).toEqual({ kind: 'escape', closedLayer: 'context-menu' });

    expect(
      await manager.handleKeyDown(
        { key: 'Escape' },
        { playlistInlineEditing: true, metadataEditorOpen: true, dropdownOpen: true },
      ),
    ).toEqual({ kind: 'escape', closedLayer: 'playlist-inline-edit' });

    expect(
      await manager.handleKeyDown(
        { key: 'Escape' },
        { metadataEditorOpen: true, dropdownOpen: true },
      ),
    ).toEqual({ kind: 'escape', closedLayer: 'metadata-editor' });

    expect(await manager.handleKeyDown({ key: 'Escape' }, { dropdownOpen: true })).toEqual({
      kind: 'escape',
      closedLayer: 'dropdown',
    });

    expect(await manager.handleKeyDown({ key: 'Escape' }, {})).toEqual({
      kind: 'ignored',
      reason: 'no-open-layer',
    });
  });
});
