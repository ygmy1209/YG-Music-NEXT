import {
  DEFAULT_SHORTCUT_BINDINGS,
  type ShortcutAction,
  type ShortcutBindings,
} from '@yg-music/shared';
import { createStore, type StoreApi } from 'zustand/vanilla';
import type { ConfigManager } from '../services/config-manager.ts';

export interface KeyboardInputEvent {
  readonly key: string;
  readonly code?: string;
  readonly ctrlKey?: boolean;
  readonly shiftKey?: boolean;
  readonly altKey?: boolean;
  readonly metaKey?: boolean;
  readonly isInputFocused?: boolean;
}

export type EscapeLayer =
  | 'shortcut-recording'
  | 'queue-panel'
  | 'context-menu'
  | 'playlist-inline-edit'
  | 'metadata-editor'
  | 'dropdown';

export interface OpenUiLayers {
  readonly queuePanelOpen?: boolean;
  readonly contextMenuOpen?: boolean;
  readonly playlistInlineEditing?: boolean;
  readonly metadataEditorOpen?: boolean;
  readonly dropdownOpen?: boolean;
}

export interface ShortcutConflictInfo {
  readonly action: ShortcutAction;
  readonly conflictingAction: ShortcutAction;
  readonly keyCombo: string;
}

export interface ShortcutManagerState {
  readonly recordingAction: ShortcutAction | null;
  readonly lastConflict: ShortcutConflictInfo | null;
}

export type ShortcutDispatchResult =
  | { readonly kind: 'triggered'; readonly action: ShortcutAction; readonly keyCombo: string }
  | { readonly kind: 'escape'; readonly closedLayer: EscapeLayer }
  | { readonly kind: 'recording-bound'; readonly action: ShortcutAction; readonly keyCombo: string }
  | { readonly kind: 'recording-cancelled'; readonly action: ShortcutAction }
  | {
      readonly kind: 'recording-conflict';
      readonly action: ShortcutAction;
      readonly conflictingAction: ShortcutAction;
      readonly keyCombo: string;
    }
  | {
      readonly kind: 'ignored';
      readonly reason:
        | 'modifier-only'
        | 'shortcuts-disabled'
        | 'input-focused-passthrough'
        | 'unbound'
        | 'no-open-layer';
    };

const MODIFIER_KEYS = new Set(['Control', 'Shift', 'Alt', 'Meta', 'OS', 'AltGraph']);
const FUNCTION_KEY_PATTERN = /^F([1-9]|1[0-2])$/i;
const ALL_SHORTCUT_ACTIONS: readonly ShortcutAction[] = [
  'playPause',
  'seekBackward5s',
  'seekForward5s',
  'volumeUp',
  'volumeDown',
  'previousTrack',
  'nextTrack',
  'toggleQueue',
  'focusSearch',
  'minimizeWindow',
  'quitApp',
];

function normalizeBaseKey(key: string, code?: string): string | null {
  if (MODIFIER_KEYS.has(key) || key === 'Escape' || key === 'Esc') {
    return null;
  }

  if (code?.startsWith('Numpad')) {
    return code;
  }

  if (key === ' ' || key === 'Spacebar' || code === 'Space') {
    return 'Space';
  }

  if (FUNCTION_KEY_PATTERN.test(key)) {
    return key.toUpperCase();
  }

  if (
    key === 'ArrowUp' ||
    key === 'ArrowDown' ||
    key === 'ArrowLeft' ||
    key === 'ArrowRight' ||
    key === 'Enter' ||
    key === 'Tab' ||
    key === 'Backspace' ||
    key === 'Delete' ||
    key === 'Home' ||
    key === 'End' ||
    key === 'PageUp' ||
    key === 'PageDown'
  ) {
    return key;
  }

  if (key.length === 1) {
    return key.toUpperCase();
  }

  return key;
}

/**
 * 将跨平台按键事件规范化为唯一组合键字符串（如 Ctrl+F / Shift+ArrowLeft / F5 / NumpadAdd）。
 * 单独按下纯修饰键或 Escape 返回 null。
 */
export function normalizeShortcutEvent(event: KeyboardInputEvent): string | null {
  const baseKey = normalizeBaseKey(event.key, event.code);
  if (baseKey === null) {
    return null;
  }

  const parts: string[] = [];
  if (event.ctrlKey || event.metaKey) {
    parts.push('Ctrl');
  }
  if (event.shiftKey) {
    parts.push('Shift');
  }
  if (event.altKey) {
    parts.push('Alt');
  }
  parts.push(baseKey);
  return parts.join('+');
}

export function isFunctionKeyCombo(normalizedCombo: string): boolean {
  const segments = normalizedCombo.split('+');
  const last = segments[segments.length - 1] ?? '';
  return FUNCTION_KEY_PATTERN.test(last);
}

/**
 * 输入框焦点智能放行判定：
 * 焦点位于输入框内时，放行不带 Ctrl/Alt 的单键或纯 Shift 组合；
 * 含 Ctrl/Alt 修饰键或 F1~F12 功能键依然正常触发快捷键。
 */
export function shouldBypassForFocusedInput(
  event: KeyboardInputEvent,
  normalizedCombo: string,
): boolean {
  if (!event.isInputFocused) {
    return false;
  }
  const hasCtrlOrAlt = Boolean(event.ctrlKey || event.metaKey || event.altKey);
  if (hasCtrlOrAlt || isFunctionKeyCombo(normalizedCombo)) {
    return false;
  }
  return true;
}

/**
 * 内置固定 Esc 优先级栈（单次按 Esc 严格关闭最高优先级的一层）。
 */
export function resolveEscapeLayer(
  isRecordingShortcut: boolean,
  layers: OpenUiLayers = {},
): EscapeLayer | null {
  if (isRecordingShortcut) {
    return 'shortcut-recording';
  }
  if (layers.queuePanelOpen) {
    return 'queue-panel';
  }
  if (layers.contextMenuOpen) {
    return 'context-menu';
  }
  if (layers.playlistInlineEditing) {
    return 'playlist-inline-edit';
  }
  if (layers.metadataEditorOpen) {
    return 'metadata-editor';
  }
  if (layers.dropdownOpen) {
    return 'dropdown';
  }
  return null;
}

/**
 * 11 项可自定义快捷键无界面状态机：
 * - 录制态自动全局加锁屏蔽快捷键触发；
 * - 组合键冲突拦截，拒绝覆盖并保留原键位；
 * - 输入框智能放行（单键/Shift 组合放行打字，Ctrl/Alt 与 F1~F12 照常生效）；
 * - 内置固定 Esc 优先级栈。
 */
export class ShortcutManager {
  public readonly store: StoreApi<ShortcutManagerState>;

  private readonly configManager: ConfigManager;

  public constructor(configManager: ConfigManager) {
    this.configManager = configManager;
    this.store = createStore<ShortcutManagerState>(() => ({
      recordingAction: null,
      lastConflict: null,
    }));
  }

  public getState(): ShortcutManagerState {
    return this.store.getState();
  }

  public isRecording(): boolean {
    return this.store.getState().recordingAction !== null;
  }

  public getBindings(): ShortcutBindings {
    return this.configManager.getConfig().shortcuts.bindings;
  }

  public isEnabled(): boolean {
    return this.configManager.getConfig().shortcuts.enabled;
  }

  public async setEnabled(enabled: boolean): Promise<void> {
    await this.configManager.updateConfig((current) => ({
      ...current,
      shortcuts: {
        ...current.shortcuts,
        enabled,
      },
    }));
  }

  public startRecording(action: ShortcutAction): void {
    this.store.setState({
      recordingAction: action,
      lastConflict: null,
    });
  }

  public cancelRecording(): void {
    if (this.store.getState().recordingAction !== null) {
      this.store.setState({ recordingAction: null });
    }
  }

  public handleRecordingBlur(): void {
    this.cancelRecording();
  }

  public async clearBinding(action: ShortcutAction): Promise<void> {
    if (this.store.getState().recordingAction === action) {
      this.store.setState({ recordingAction: null });
    }
    await this.configManager.updateConfig((current) => ({
      ...current,
      shortcuts: {
        ...current.shortcuts,
        bindings: {
          ...current.shortcuts.bindings,
          [action]: null,
        },
      },
    }));
  }

  /**
   * 恢复全部 11 项默认快捷键并重新启用总开关。
   */
  public async resetToDefaults(): Promise<void> {
    this.store.setState({ recordingAction: null, lastConflict: null });
    await this.configManager.updateConfig((current) => ({
      ...current,
      shortcuts: {
        enabled: true,
        bindings: { ...DEFAULT_SHORTCUT_BINDINGS },
      },
    }));
  }

  public async handleKeyDown(
    event: KeyboardInputEvent,
    openLayers: OpenUiLayers = {},
  ): Promise<ShortcutDispatchResult> {
    const recordingAction = this.store.getState().recordingAction;

    // 1. 录制态加锁：完全屏蔽全局快捷键触发
    if (recordingAction !== null) {
      if (event.key === 'Escape' || event.key === 'Esc') {
        this.store.setState({ recordingAction: null });
        return { kind: 'recording-cancelled', action: recordingAction };
      }

      const normalized = normalizeShortcutEvent(event);
      if (normalized === null) {
        return { kind: 'ignored', reason: 'modifier-only' };
      }

      const bindings = this.getBindings();
      const conflictingAction = this.findConflictingAction(recordingAction, normalized, bindings);
      if (conflictingAction !== null) {
        this.store.setState({
          recordingAction: null,
          lastConflict: {
            action: recordingAction,
            conflictingAction,
            keyCombo: normalized,
          },
        });
        return {
          kind: 'recording-conflict',
          action: recordingAction,
          conflictingAction,
          keyCombo: normalized,
        };
      }

      this.store.setState({ recordingAction: null, lastConflict: null });
      await this.configManager.updateConfig((current) => ({
        ...current,
        shortcuts: {
          ...current.shortcuts,
          bindings: {
            ...current.shortcuts.bindings,
            [recordingAction]: normalized,
          },
        },
      }));
      return { kind: 'recording-bound', action: recordingAction, keyCombo: normalized };
    }

    // 2. 内置固定 Esc 优先级栈（不受总开关控制）
    if (event.key === 'Escape' || event.key === 'Esc') {
      const closedLayer = resolveEscapeLayer(false, openLayers);
      if (closedLayer === null) {
        return { kind: 'ignored', reason: 'no-open-layer' };
      }
      return { kind: 'escape', closedLayer };
    }

    // 3. 全局总开关检查
    if (!this.isEnabled()) {
      return { kind: 'ignored', reason: 'shortcuts-disabled' };
    }

    // 4. 组合键规范化与输入框智能放行
    const normalized = normalizeShortcutEvent(event);
    if (normalized === null) {
      return { kind: 'ignored', reason: 'modifier-only' };
    }

    if (shouldBypassForFocusedInput(event, normalized)) {
      return { kind: 'ignored', reason: 'input-focused-passthrough' };
    }

    // 5. 查表派发对应动作
    const bindings = this.getBindings();
    for (const action of ALL_SHORTCUT_ACTIONS) {
      if (bindings[action] === normalized) {
        return { kind: 'triggered', action, keyCombo: normalized };
      }
    }

    return { kind: 'ignored', reason: 'unbound' };
  }

  private findConflictingAction(
    targetAction: ShortcutAction,
    candidateCombo: string,
    bindings: ShortcutBindings,
  ): ShortcutAction | null {
    for (const action of ALL_SHORTCUT_ACTIONS) {
      if (action !== targetAction && bindings[action] === candidateCombo) {
        return action;
      }
    }
    return null;
  }
}
