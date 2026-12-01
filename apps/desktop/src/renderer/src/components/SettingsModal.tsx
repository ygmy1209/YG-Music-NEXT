import {
  createDefaultEqBands,
  EQ_PRESETS,
  type EqBandConfig,
  type FontSizePreset,
  type ReplayGainMode,
  SHORTCUT_ACTION_META,
  type ShortcutAction,
  WINDOW_SIZE_PRESETS,
  type WindowSizePreset,
} from '@yg-music/shared';
import {
  AlertTriangle,
  Check,
  Download,
  FolderPlus,
  FolderSync,
  Keyboard,
  Palette,
  RefreshCw,
  RotateCcw,
  Sliders,
  Sparkles,
  Trash2,
  Upload,
  Volume2,
  X,
} from 'lucide-react';
import { useMemo, useState } from 'react';
import { type SettingsTabId, useDesktopStore } from '../store/use-desktop-store.ts';
import { TRANSITION_REGISTRY } from '../transitions/registry.ts';

const SETTINGS_TABS: readonly {
  readonly id: SettingsTabId;
  readonly label: string;
  readonly icon: typeof Sliders;
}[] = [
  { id: 'general', label: '通用与列表', icon: Sliders },
  { id: 'appearance', label: '外观与主题', icon: Palette },
  { id: 'playback', label: '发烧友音频', icon: Volume2 },
  { id: 'shortcuts', label: '快捷键设置', icon: Keyboard },
];

const FONT_SIZE_OPTIONS: readonly FontSizePreset[] = [14, 15, 16, 17, 18, 20];

const FONT_FAMILY_OPTIONS: readonly { readonly id: string; readonly label: string }[] = [
  { id: 'default', label: '系统默认无衬线' },
  { id: 'yahei-sc', label: '雅黑 / 苹方中文' },
  { id: 'harmony-clean', label: '现代清雅无衬线' },
  { id: 'geek-mono', label: '极客等宽字体' },
];

const REPLAY_GAIN_OPTIONS: readonly { readonly id: ReplayGainMode; readonly label: string }[] = [
  { id: 'off', label: '关闭' },
  { id: 'track', label: '单曲基准' },
  { id: 'album', label: '专辑基准' },
];

function formatEqFrequency(hz: number): string {
  return hz >= 1000 ? `${hz / 1000}k` : `${hz}`;
}

function getActionLabel(action: ShortcutAction): string {
  return SHORTCUT_ACTION_META.find((item) => item.action === action)?.label ?? action;
}

function formatWatchScanTime(ts: number | null): string {
  if (ts === null || !Number.isFinite(ts) || ts <= 0) {
    return '尚未扫描';
  }
  try {
    return new Intl.DateTimeFormat('zh-CN', {
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
    }).format(new Date(ts));
  } catch {
    return '已同步';
  }
}

interface SettingToggleRowProps {
  readonly title: string;
  readonly description: string;
  readonly checked: boolean;
  readonly badge?: string;
  readonly onChange: (checked: boolean) => void;
}

function SettingToggleRow({ title, description, checked, badge, onChange }: SettingToggleRowProps) {
  return (
    <div
      className="flex items-center justify-between gap-4 rounded-xl border px-4 py-3"
      style={{
        borderColor: 'var(--yg-glass-border)',
        backgroundColor: 'var(--yg-subtle-fill)',
      }}
    >
      <div className="min-w-0 flex-1">
        <div className="flex items-center gap-2">
          <span className="text-xs font-semibold">{title}</span>
          {badge !== undefined && (
            <span className="rounded-full border border-amber-400/40 bg-amber-500/15 px-2 py-0.5 text-[10px] font-medium text-amber-300">
              {badge}
            </span>
          )}
        </div>
        <p className="mt-0.5 text-[11px] leading-relaxed" style={{ color: 'var(--yg-fg-muted)' }}>
          {description}
        </p>
      </div>
      <button
        type="button"
        role="switch"
        aria-checked={checked}
        aria-label={title}
        onClick={() => onChange(!checked)}
        className="relative h-5 w-9 shrink-0 rounded-full transition-colors"
        style={{
          backgroundColor: checked ? 'var(--yg-accent)' : 'var(--yg-track-rail)',
        }}
      >
        <span
          className={`absolute top-0.5 h-4 w-4 rounded-full bg-white shadow transition-transform ${
            checked ? 'translate-x-4' : 'translate-x-0.5'
          }`}
        />
      </button>
    </div>
  );
}

export function SettingsModal() {
  const open = useDesktopStore((s) => s.settingsModalOpen);
  const activeTab = useDesktopStore((s) => s.settingsTab);
  const snapshot = useDesktopStore((s) => s.snapshot);
  const ambientPalette = useDesktopStore((s) => s.ambientPalette);
  const closeSettingsModal = useDesktopStore((s) => s.closeSettingsModal);
  const setSettingsTab = useDesktopStore((s) => s.setSettingsTab);
  const updateSettings = useDesktopStore((s) => s.updateSettings);
  const selectTheme = useDesktopStore((s) => s.selectTheme);
  const importThemeDialog = useDesktopStore((s) => s.importThemeDialog);
  const exportThemeDialog = useDesktopStore((s) => s.exportThemeDialog);
  const deleteCustomTheme = useDesktopStore((s) => s.deleteCustomTheme);
  const setAudioDevice = useDesktopStore((s) => s.setAudioDevice);
  const refreshAudioDevices = useDesktopStore((s) => s.refreshAudioDevices);
  const setShortcutsEnabled = useDesktopStore((s) => s.setShortcutsEnabled);
  const startShortcutRecording = useDesktopStore((s) => s.startShortcutRecording);
  const cancelShortcutRecording = useDesktopStore((s) => s.cancelShortcutRecording);
  const clearShortcutBinding = useDesktopStore((s) => s.clearShortcutBinding);
  const resetShortcutsToDefaults = useDesktopStore((s) => s.resetShortcutsToDefaults);
  const importing = useDesktopStore((s) => s.importing);
  const addWatchFolderDialog = useDesktopStore((s) => s.addWatchFolderDialog);
  const toggleWatchFolder = useDesktopStore((s) => s.toggleWatchFolder);
  const removeWatchFolder = useDesktopStore((s) => s.removeWatchFolder);
  const rescanWatchFolders = useDesktopStore((s) => s.rescanWatchFolders);

  const [fontFilterQuery, setFontFilterQuery] = useState('');

  const systemFonts = snapshot?.systemFonts ?? [];
  const filteredSystemFonts = useMemo(() => {
    const q = fontFilterQuery.trim().toLowerCase();
    if (q.length === 0) {
      return systemFonts;
    }
    return systemFonts.filter((font) => font.toLowerCase().includes(q));
  }, [systemFonts, fontFilterQuery]);

  if (!open || snapshot === null) {
    return null;
  }

  const {
    config,
    themes,
    customThemeIds,
    audioDevices,
    selectedAudioDeviceId,
    shortcutState,
    watchFolders,
  } = snapshot;
  const presetFontIdSet = new Set(FONT_FAMILY_OPTIONS.map((opt) => opt.id));
  const isCustomSystemFont = !presetFontIdSet.has(config.general.fontFamily);
  const customThemeSet = new Set(customThemeIds);
  const isLibmpv = snapshot.engine.backend === 'libmpv';

  const normalizedEqBands: readonly EqBandConfig[] =
    config.playback.eqBands.length === 10 ? config.playback.eqBands : createDefaultEqBands();

  const updateEqBandGain = (index: number, gainDb: number) => {
    const nextBands = normalizedEqBands.map((band, i) =>
      i === index ? { ...band, gainDb } : band,
    );
    void updateSettings({
      playback: {
        eqEnabled: true,
        eqBands: nextBands,
      },
    });
  };

  const applyEqPreset = (gainsDb: readonly number[]) => {
    const base = createDefaultEqBands();
    const nextBands = base.map((band, i) => ({
      ...band,
      gainDb: gainsDb[i] ?? 0,
    }));
    void updateSettings({
      playback: {
        eqEnabled: gainsDb.some((g) => Math.abs(g) > 0.01),
        eqBands: nextBands,
      },
    });
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/55 p-6"
      role="dialog"
      aria-modal="true"
      aria-label="设置中心"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) {
          closeSettingsModal();
        }
      }}
    >
      <div
        className="yg-glass-surface flex h-[min(680px,86vh)] w-full max-w-4xl overflow-hidden rounded-2xl border"
        style={{ boxShadow: 'var(--yg-shadow-floating)' }}
      >
        {/* 左侧分类导航栏 */}
        <aside
          className="flex w-48 shrink-0 flex-col border-r p-3.5"
          style={{
            borderColor: 'var(--yg-glass-border)',
            backgroundColor: 'var(--yg-subtle-fill)',
          }}
        >
          <div className="mb-4 px-2">
            <h2 className="text-sm font-bold tracking-wide">设置中心</h2>
            <p className="mt-0.5 text-[11px]" style={{ color: 'var(--yg-fg-muted)' }}>
              所有更改即时生效并原子持久化
            </p>
          </div>

          <nav className="space-y-1">
            {SETTINGS_TABS.map((tab) => {
              const Icon = tab.icon;
              const active = activeTab === tab.id;
              return (
                <button
                  key={tab.id}
                  type="button"
                  onClick={() => {
                    if (shortcutState.recordingAction !== null) {
                      void cancelShortcutRecording();
                    }
                    setSettingsTab(tab.id);
                  }}
                  className="flex w-full items-center gap-2.5 rounded-xl px-3 py-2.5 text-left text-xs font-medium transition-colors"
                  style={{
                    backgroundColor: active ? 'var(--yg-accent-soft)' : 'transparent',
                    color: active ? 'var(--yg-accent)' : 'var(--yg-fg-secondary)',
                  }}
                >
                  <Icon className="h-4 w-4 shrink-0" />
                  <span>{tab.label}</span>
                </button>
              );
            })}
          </nav>

          <div
            className="mt-auto rounded-xl border p-2.5 text-[10px] leading-relaxed"
            style={{
              borderColor: 'var(--yg-glass-border)',
              color: 'var(--yg-fg-muted)',
            }}
          >
            <div className="font-semibold" style={{ color: 'var(--yg-fg-secondary)' }}>
              {isLibmpv ? `libmpv ${snapshot.engine.apiVersion ?? ''}` : 'WebMedia 兜底'}
            </div>
            <div className="mt-0.5">双备份原子配置 · Zod 强校验</div>
          </div>
        </aside>

        {/* 右侧设置内容面板 */}
        <div className="flex min-w-0 flex-1 flex-col">
          <div
            className="flex h-13 shrink-0 items-center justify-between border-b px-6"
            style={{ borderColor: 'var(--yg-glass-border)' }}
          >
            <h3 className="text-sm font-semibold">
              {SETTINGS_TABS.find((t) => t.id === activeTab)?.label}
            </h3>
            <button
              type="button"
              aria-label="关闭设置中心"
              onClick={closeSettingsModal}
              className="flex h-7 w-7 items-center justify-center rounded-lg transition-colors hover:bg-white/10"
              style={{ color: 'var(--yg-fg-secondary)' }}
            >
              <X className="h-4 w-4" />
            </button>
          </div>

          <div className="yg-scroll flex-1 space-y-5 overflow-y-auto p-6">
            {/* ==================== Tab 1: 通用与列表 ==================== */}
            {activeTab === 'general' && (
              <>
                <section className="space-y-3">
                  <h4
                    className="text-[11px] font-semibold uppercase tracking-wider"
                    style={{ color: 'var(--yg-fg-muted)' }}
                  >
                    动效与播放舞台转场
                  </h4>
                  <SettingToggleRow
                    title="显示动画效果"
                    description="全局动效总开关（一票否决）。关闭后自动禁用一切播放舞台切歌转场、频谱动画与过渡动效。"
                    checked={config.general.enableAnimations}
                    onChange={(checked) => {
                      void updateSettings({ general: { enableAnimations: checked } });
                    }}
                  />

                  <div
                    className="rounded-xl border p-4"
                    style={{
                      borderColor: 'var(--yg-glass-border)',
                      backgroundColor: 'var(--yg-subtle-fill)',
                      opacity: config.general.enableAnimations ? 1 : 0.6,
                    }}
                  >
                    <div className="mb-2.5 flex items-center justify-between">
                      <div>
                        <div className="text-xs font-semibold">切歌 / 切视频过场动画</div>
                        <p className="mt-0.5 text-[11px]" style={{ color: 'var(--yg-fg-muted)' }}>
                          {config.general.enableAnimations
                            ? '读取自单一注册表 transitions/registry.ts，即时作用于全屏播放舞台'
                            : '全局「显示动画效果」已关闭，当前强制无过渡直切'}
                        </p>
                      </div>
                    </div>
                    <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                      {TRANSITION_REGISTRY.map((effect) => {
                        const selected = config.general.transitionEffectId === effect.id;
                        return (
                          <button
                            key={effect.id}
                            type="button"
                            disabled={!config.general.enableAnimations}
                            onClick={() => {
                              void updateSettings({
                                general: { transitionEffectId: effect.id },
                              });
                            }}
                            className="flex items-start justify-between rounded-xl border px-3 py-2.5 text-left transition-colors disabled:cursor-not-allowed"
                            style={{
                              borderColor: selected ? 'var(--yg-accent)' : 'var(--yg-glass-border)',
                              backgroundColor: selected ? 'var(--yg-accent-soft)' : 'transparent',
                            }}
                          >
                            <div className="min-w-0 pr-2">
                              <div className="text-xs font-semibold">{effect.name}</div>
                              <div
                                className="mt-0.5 text-[10px] leading-snug"
                                style={{ color: 'var(--yg-fg-muted)' }}
                              >
                                {effect.description}
                              </div>
                            </div>
                            {selected && (
                              <Check
                                className="mt-0.5 h-3.5 w-3.5 shrink-0"
                                style={{ color: 'var(--yg-accent)' }}
                              />
                            )}
                          </button>
                        );
                      })}
                    </div>
                  </div>
                </section>

                <section className="space-y-3">
                  <h4
                    className="text-[11px] font-semibold uppercase tracking-wider"
                    style={{ color: 'var(--yg-fg-muted)' }}
                  >
                    窗口尺寸与曲库列表偏好
                  </h4>

                  <div
                    className="rounded-xl border p-4"
                    style={{
                      borderColor: 'var(--yg-glass-border)',
                      backgroundColor: 'var(--yg-subtle-fill)',
                    }}
                  >
                    <div className="mb-2 text-xs font-semibold">预设窗口尺寸</div>
                    <div className="flex flex-wrap gap-2">
                      {(Object.keys(WINDOW_SIZE_PRESETS) as WindowSizePreset[]).map((presetKey) => {
                        const spec = WINDOW_SIZE_PRESETS[presetKey];
                        const active = config.general.windowSizePreset === presetKey;
                        return (
                          <button
                            key={presetKey}
                            type="button"
                            onClick={() => {
                              void updateSettings({
                                general: { windowSizePreset: presetKey },
                              });
                            }}
                            className="rounded-lg border px-2.5 py-1.5 text-xs font-medium transition-colors"
                            style={{
                              borderColor: active ? 'var(--yg-accent)' : 'var(--yg-glass-border)',
                              backgroundColor: active ? 'var(--yg-accent-soft)' : 'transparent',
                              color: active ? 'var(--yg-accent)' : 'var(--yg-fg-secondary)',
                            }}
                          >
                            {spec.label}
                          </button>
                        );
                      })}
                    </div>
                  </div>

                  <div
                    className="flex items-center justify-between gap-4 rounded-xl border px-4 py-3"
                    style={{
                      borderColor: 'var(--yg-glass-border)',
                      backgroundColor: 'var(--yg-subtle-fill)',
                    }}
                  >
                    <div>
                      <div className="text-xs font-semibold">新导入 / 收藏曲目插入位置</div>
                      <p className="mt-0.5 text-[11px]" style={{ color: 'var(--yg-fg-muted)' }}>
                        决定导入文件或将曲目加入歌单时的默认排序位置（O(1) 浮点排序键）
                      </p>
                    </div>
                    <div
                      className="flex shrink-0 rounded-lg border p-0.5 text-xs"
                      style={{ borderColor: 'var(--yg-glass-border)' }}
                    >
                      {(
                        [
                          { id: 'top', label: '列表顶部' },
                          { id: 'bottom', label: '列表底部' },
                        ] as const
                      ).map((opt) => {
                        const active = config.list.insertPosition === opt.id;
                        return (
                          <button
                            key={opt.id}
                            type="button"
                            onClick={() => {
                              void updateSettings({ list: { insertPosition: opt.id } });
                            }}
                            className="rounded-md px-3 py-1 font-medium transition-colors"
                            style={{
                              backgroundColor: active ? 'var(--yg-accent-soft)' : 'transparent',
                              color: active ? 'var(--yg-accent)' : 'var(--yg-fg-secondary)',
                            }}
                          >
                            {opt.label}
                          </button>
                        );
                      })}
                    </div>
                  </div>

                  <SettingToggleRow
                    title="关闭窗口时最小化到系统托盘"
                    description="开启后点击窗口关闭按钮时保留后台播放与托盘驻留，不直接退出进程。"
                    checked={config.general.minimizeToTrayOnClose}
                    onChange={(checked) => {
                      void updateSettings({ general: { minimizeToTrayOnClose: checked } });
                    }}
                  />
                </section>

                {/* 后台目录监控（Watch Folders · Rust notify + SQLite） */}
                <section className="space-y-3">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div>
                      <h4
                        className="text-[11px] font-semibold uppercase tracking-wider"
                        style={{ color: 'var(--yg-fg-muted)' }}
                      >
                        后台曲库监控目录（Watch Folders · Rust notify）
                      </h4>
                      <p className="mt-0.5 text-[11px]" style={{ color: 'var(--yg-fg-muted)' }}>
                        基于 Rust 原生文件系统监听器实时捕获音视频增删并自动增量同步至曲库
                      </p>
                    </div>
                    <div className="flex items-center gap-2">
                      <button
                        type="button"
                        disabled={importing}
                        onClick={() => {
                          void addWatchFolderDialog();
                        }}
                        className="flex items-center gap-1.5 rounded-lg border px-3 py-1.5 text-xs font-medium transition-colors hover:brightness-110 disabled:opacity-50"
                        style={{
                          borderColor: 'var(--yg-glass-border)',
                          backgroundColor: 'var(--yg-accent-soft)',
                          color: 'var(--yg-accent)',
                        }}
                      >
                        <FolderPlus className="h-3.5 w-3.5" />
                        <span>添加监控目录</span>
                      </button>
                      {watchFolders.length > 0 && (
                        <button
                          type="button"
                          disabled={importing}
                          onClick={() => {
                            void rescanWatchFolders();
                          }}
                          className="flex items-center gap-1.5 rounded-lg border px-2.5 py-1.5 text-xs font-medium transition-colors hover:brightness-110 disabled:opacity-50"
                          style={{
                            borderColor: 'var(--yg-glass-border)',
                            backgroundColor: 'var(--yg-subtle-fill)',
                            color: 'var(--yg-fg-secondary)',
                          }}
                        >
                          <FolderSync className="h-3.5 w-3.5" />
                          <span>立即同步</span>
                        </button>
                      )}
                    </div>
                  </div>

                  {watchFolders.length === 0 ? (
                    <div
                      className="rounded-xl border border-dashed px-4 py-5 text-center text-xs"
                      style={{
                        borderColor: 'var(--yg-glass-border)',
                        color: 'var(--yg-fg-muted)',
                      }}
                    >
                      尚未配置监控目录。添加本地音乐/MV 文件夹后，放入新曲目将自动增量入库。
                    </div>
                  ) : (
                    <div className="space-y-2">
                      {watchFolders.map((folder) => (
                        <div
                          key={folder.id}
                          className="flex items-center justify-between gap-3 rounded-xl border px-3.5 py-2.5"
                          style={{
                            borderColor: 'var(--yg-glass-border)',
                            backgroundColor: 'var(--yg-subtle-fill)',
                          }}
                        >
                          <div className="min-w-0 flex-1">
                            <div className="flex items-center gap-2">
                              <span className="truncate font-mono text-xs font-medium">
                                {folder.folderPath}
                              </span>
                              <span
                                className="shrink-0 rounded-full px-2 py-0.5 text-[10px] font-medium"
                                style={{
                                  backgroundColor: folder.enabled
                                    ? 'var(--yg-accent-soft)'
                                    : 'var(--yg-surface-elevated)',
                                  color: folder.enabled ? 'var(--yg-accent)' : 'var(--yg-fg-muted)',
                                }}
                              >
                                {folder.enabled ? '监听中' : '已暂停'}
                              </span>
                            </div>
                            <div
                              className="mt-0.5 text-[10px]"
                              style={{ color: 'var(--yg-fg-muted)' }}
                            >
                              最近同步：{formatWatchScanTime(folder.lastScanAt)}
                            </div>
                          </div>

                          <div className="flex shrink-0 items-center gap-1.5">
                            <button
                              type="button"
                              role="switch"
                              aria-checked={folder.enabled}
                              aria-label={`切换监控目录 ${folder.folderPath}`}
                              onClick={() => {
                                void toggleWatchFolder(folder.id, !folder.enabled);
                              }}
                              className="relative h-5 w-9 shrink-0 rounded-full transition-colors"
                              style={{
                                backgroundColor: folder.enabled
                                  ? 'var(--yg-accent)'
                                  : 'var(--yg-track-rail)',
                              }}
                            >
                              <span
                                className={`absolute top-0.5 h-4 w-4 rounded-full bg-white shadow transition-transform ${
                                  folder.enabled ? 'translate-x-4' : 'translate-x-0.5'
                                }`}
                              />
                            </button>
                            <button
                              type="button"
                              disabled={importing}
                              title="立即增量扫描此目录"
                              aria-label={`扫描目录 ${folder.folderPath}`}
                              onClick={() => {
                                void rescanWatchFolders(folder.id);
                              }}
                              className="flex h-7 w-7 items-center justify-center rounded-lg border transition-colors hover:bg-white/10 disabled:opacity-40"
                              style={{
                                borderColor: 'var(--yg-glass-border)',
                                color: 'var(--yg-fg-secondary)',
                              }}
                            >
                              <RefreshCw className="h-3.5 w-3.5" />
                            </button>
                            <button
                              type="button"
                              title="移除此监控目录（保留已导入曲目）"
                              aria-label={`移除监控目录 ${folder.folderPath}`}
                              onClick={() => {
                                void removeWatchFolder(folder.id);
                              }}
                              className="flex h-7 w-7 items-center justify-center rounded-lg border transition-colors hover:bg-red-500/20"
                              style={{
                                borderColor: 'var(--yg-glass-border)',
                                color: 'var(--yg-danger)',
                              }}
                            >
                              <Trash2 className="h-3.5 w-3.5" />
                            </button>
                          </div>
                        </div>
                      ))}
                    </div>
                  )}
                </section>
              </>
            )}

            {/* ==================== Tab 2: 外观与纯 JSON 主题 ==================== */}
            {activeTab === 'appearance' && (
              <>
                <section className="space-y-3">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div>
                      <h4 className="text-xs font-semibold">纯 JSON 配置主题引擎</h4>
                      <p className="mt-0.5 text-[11px]" style={{ color: 'var(--yg-fg-muted)' }}>
                        内置克制磨砂主题与用户自定义 JSON 主题（Zod 严格校验，毛玻璃模糊约束
                        8~16px）
                      </p>
                    </div>
                    <div className="flex items-center gap-2">
                      <button
                        type="button"
                        onClick={() => {
                          void importThemeDialog();
                        }}
                        className="flex items-center gap-1.5 rounded-lg border px-3 py-1.5 text-xs font-medium transition-colors hover:brightness-110"
                        style={{
                          borderColor: 'var(--yg-glass-border)',
                          backgroundColor: 'var(--yg-subtle-fill)',
                          color: 'var(--yg-fg-primary)',
                        }}
                      >
                        <Upload className="h-3.5 w-3.5" />
                        <span>导入 JSON 主题</span>
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          void exportThemeDialog(snapshot.theme.id);
                        }}
                        className="flex items-center gap-1.5 rounded-lg border px-3 py-1.5 text-xs font-medium transition-colors hover:brightness-110"
                        style={{
                          borderColor: 'var(--yg-glass-border)',
                          backgroundColor: 'var(--yg-subtle-fill)',
                          color: 'var(--yg-fg-primary)',
                        }}
                      >
                        <Download className="h-3.5 w-3.5" />
                        <span>导出当前主题</span>
                      </button>
                    </div>
                  </div>

                  <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                    {themes.map((theme) => {
                      const isActive = snapshot.theme.id === theme.id;
                      const isCustom = customThemeSet.has(theme.id);
                      return (
                        <div
                          key={theme.id}
                          className="flex items-center justify-between rounded-xl border p-3 transition-colors"
                          style={{
                            borderColor: isActive ? 'var(--yg-accent)' : 'var(--yg-glass-border)',
                            backgroundColor: isActive
                              ? 'var(--yg-accent-soft)'
                              : 'var(--yg-subtle-fill)',
                          }}
                        >
                          <button
                            type="button"
                            onClick={() => {
                              void selectTheme(theme.id);
                            }}
                            className="flex min-w-0 flex-1 items-center gap-3 text-left"
                          >
                            {/* 主题色板预览 */}
                            <div
                              className="relative flex h-11 w-14 shrink-0 flex-col justify-between overflow-hidden rounded-lg border p-1.5"
                              style={{
                                backgroundColor: theme.tokens.surfaceBase,
                                borderColor: theme.tokens.glassHighlightBorder,
                              }}
                            >
                              <div
                                className="h-2 w-8 rounded-full"
                                style={{ backgroundColor: theme.tokens.accentBrand }}
                              />
                              <div className="flex gap-1">
                                <span
                                  className="h-2.5 flex-1 rounded"
                                  style={{ backgroundColor: theme.tokens.surfaceElevated }}
                                />
                                <span
                                  className="h-2.5 w-3 rounded"
                                  style={{ backgroundColor: theme.tokens.fgPrimary }}
                                />
                              </div>
                            </div>

                            <div className="min-w-0 flex-1">
                              <div className="flex items-center gap-1.5">
                                <span className="truncate text-xs font-semibold">{theme.name}</span>
                                <span
                                  className="rounded px-1.5 py-0.5 text-[10px]"
                                  style={{
                                    backgroundColor: 'var(--yg-subtle-fill)',
                                    color: 'var(--yg-fg-muted)',
                                  }}
                                >
                                  {theme.appearance === 'light' ? '浅色' : '深色'}
                                </span>
                                {isCustom && (
                                  <span
                                    className="rounded px-1.5 py-0.5 text-[10px]"
                                    style={{
                                      backgroundColor: 'var(--yg-accent-soft)',
                                      color: 'var(--yg-accent)',
                                    }}
                                  >
                                    自定义
                                  </span>
                                )}
                              </div>
                              <div
                                className="mt-1 truncate text-[10px]"
                                style={{ color: 'var(--yg-fg-muted)' }}
                              >
                                blur {theme.tokens.glassBlurPx}px · {theme.author ?? '社区主题'}
                              </div>
                            </div>
                          </button>

                          <div className="ml-2 flex items-center gap-1">
                            {isActive && (
                              <Check className="h-4 w-4" style={{ color: 'var(--yg-accent)' }} />
                            )}
                            {isCustom && (
                              <button
                                type="button"
                                title="删除自定义主题"
                                aria-label={`删除主题 ${theme.name}`}
                                onClick={() => {
                                  void deleteCustomTheme(theme.id);
                                }}
                                className="flex h-7 w-7 items-center justify-center rounded-lg transition-colors hover:bg-red-500/20"
                                style={{ color: 'var(--yg-danger)' }}
                              >
                                <Trash2 className="h-3.5 w-3.5" />
                              </button>
                            )}
                          </div>
                        </div>
                      );
                    })}
                  </div>
                </section>

                {/* OKLCH 动态氛围取色状态展示 */}
                <section
                  className="flex items-center justify-between gap-4 rounded-xl border px-4 py-3"
                  style={{
                    borderColor: 'var(--yg-glass-border)',
                    backgroundColor: 'var(--yg-subtle-fill)',
                  }}
                >
                  <div className="min-w-0">
                    <div className="flex items-center gap-1.5 text-xs font-semibold">
                      <Sparkles
                        className="h-3.5 w-3.5"
                        style={{ color: 'var(--yg-stage-accent)' }}
                      />
                      <span>OKLCH 对比度受控动态氛围取色</span>
                    </div>
                    <p className="mt-1 text-[11px]" style={{ color: 'var(--yg-fg-muted)' }}>
                      自动提取当前播放专辑封面主色调，并将 OKLCH
                      明度与彩度严格约束在可读性安全区间，仅作用于播放舞台氛围晕染与强调色。
                    </p>
                  </div>
                  <div className="flex shrink-0 items-center gap-2">
                    <span
                      className="h-6 w-6 rounded-full border"
                      title={ambientPalette?.accent ?? snapshot.theme.tokens.accentBrand}
                      style={{
                        backgroundColor: 'var(--yg-stage-accent)',
                        borderColor: 'var(--yg-glass-border)',
                      }}
                    />
                    <span
                      className="font-mono text-[10px]"
                      style={{ color: 'var(--yg-fg-secondary)' }}
                    >
                      {ambientPalette !== null
                        ? `L ${ambientPalette.accentOklch.l.toFixed(2)} · C ${ambientPalette.accentOklch.c.toFixed(2)}`
                        : '主题默认'}
                    </span>
                  </div>
                </section>

                {/* 字号与字体 */}
                <section className="space-y-3">
                  <div
                    className="rounded-xl border p-4"
                    style={{
                      borderColor: 'var(--yg-glass-border)',
                      backgroundColor: 'var(--yg-subtle-fill)',
                    }}
                  >
                    <div className="mb-2.5 flex items-center justify-between">
                      <span className="text-xs font-semibold">界面基准字号</span>
                      <span className="font-mono text-xs" style={{ color: 'var(--yg-accent)' }}>
                        {config.general.fontSizePx}px
                      </span>
                    </div>
                    <div className="flex flex-wrap gap-2">
                      {FONT_SIZE_OPTIONS.map((size) => {
                        const active = config.general.fontSizePx === size;
                        return (
                          <button
                            key={size}
                            type="button"
                            onClick={() => {
                              void updateSettings({ general: { fontSizePx: size } });
                            }}
                            className="rounded-lg border px-3 py-1.5 font-mono text-xs font-medium transition-colors"
                            style={{
                              borderColor: active ? 'var(--yg-accent)' : 'var(--yg-glass-border)',
                              backgroundColor: active ? 'var(--yg-accent-soft)' : 'transparent',
                              color: active ? 'var(--yg-accent)' : 'var(--yg-fg-secondary)',
                            }}
                          >
                            {size}px
                          </button>
                        );
                      })}
                    </div>
                  </div>

                  <div
                    className="space-y-3 rounded-xl border p-4"
                    style={{
                      borderColor: 'var(--yg-glass-border)',
                      backgroundColor: 'var(--yg-subtle-fill)',
                    }}
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-xs font-semibold">界面字体风格</span>
                      <span className="font-mono text-[10px]" style={{ color: 'var(--yg-accent)' }}>
                        当前：
                        {isCustomSystemFont
                          ? config.general.fontFamily
                          : (FONT_FAMILY_OPTIONS.find((o) => o.id === config.general.fontFamily)
                              ?.label ?? config.general.fontFamily)}
                      </span>
                    </div>
                    <div className="grid grid-cols-2 gap-2">
                      {FONT_FAMILY_OPTIONS.map((opt) => {
                        const active = config.general.fontFamily === opt.id;
                        return (
                          <button
                            key={opt.id}
                            type="button"
                            onClick={() => {
                              void updateSettings({ general: { fontFamily: opt.id } });
                            }}
                            className="rounded-lg border px-3 py-2 text-left text-xs font-medium transition-colors"
                            style={{
                              borderColor: active ? 'var(--yg-accent)' : 'var(--yg-glass-border)',
                              backgroundColor: active ? 'var(--yg-accent-soft)' : 'transparent',
                              color: active ? 'var(--yg-accent)' : 'var(--yg-fg-secondary)',
                            }}
                          >
                            {opt.label}
                          </button>
                        );
                      })}
                    </div>

                    {systemFonts.length > 0 && (
                      <div
                        className="space-y-2 border-t pt-3"
                        style={{ borderColor: 'var(--yg-glass-border)' }}
                      >
                        <div className="flex items-center justify-between gap-2">
                          <span className="text-[11px] font-medium">
                            本机已安装字体（共 {systemFonts.length} 族）
                          </span>
                          <input
                            type="text"
                            value={fontFilterQuery}
                            onChange={(e) => setFontFilterQuery(e.target.value)}
                            placeholder="筛选本机字体..."
                            aria-label="筛选本机字体"
                            className="w-40 rounded-md border px-2 py-1 text-[11px] outline-none"
                            style={{
                              borderColor: 'var(--yg-glass-border)',
                              backgroundColor: 'var(--yg-surface-elevated)',
                              color: 'var(--yg-fg-primary)',
                            }}
                          />
                        </div>
                        <select
                          aria-label="选择本机系统字体"
                          value={isCustomSystemFont ? config.general.fontFamily : ''}
                          onChange={(e) => {
                            const val = e.target.value;
                            if (val.length > 0) {
                              void updateSettings({ general: { fontFamily: val } });
                            }
                          }}
                          className="w-full rounded-lg border px-3 py-2 text-xs outline-none"
                          style={{
                            borderColor: 'var(--yg-glass-border)',
                            backgroundColor: 'var(--yg-surface-elevated)',
                            color: 'var(--yg-fg-primary)',
                          }}
                        >
                          <option value="">
                            {isCustomSystemFont
                              ? `当前使用：${config.general.fontFamily}`
                              : `从本机 ${filteredSystemFonts.length} 种字体中任选一款...`}
                          </option>
                          {filteredSystemFonts.map((fontName) => (
                            <option key={fontName} value={fontName}>
                              {fontName}
                            </option>
                          ))}
                        </select>
                      </div>
                    )}
                  </div>
                </section>
              </>
            )}

            {/* ==================== Tab 3: 播放与发烧友音频控制台 ==================== */}
            {activeTab === 'playback' && (
              <>
                <section className="space-y-3">
                  <h4
                    className="text-[11px] font-semibold uppercase tracking-wider"
                    style={{ color: 'var(--yg-fg-muted)' }}
                  >
                    音频输出与发烧友直出管线
                  </h4>

                  {/* 音频输出设备选择 */}
                  <div
                    className="rounded-xl border p-4"
                    style={{
                      borderColor: 'var(--yg-glass-border)',
                      backgroundColor: 'var(--yg-subtle-fill)',
                    }}
                  >
                    <div className="mb-2 flex items-center justify-between">
                      <span className="text-xs font-semibold">音频输出设备路由</span>
                      <button
                        type="button"
                        onClick={() => {
                          void refreshAudioDevices();
                        }}
                        className="flex items-center gap-1 rounded-md px-2 py-1 text-[11px] transition-colors hover:bg-white/10"
                        style={{ color: 'var(--yg-accent)' }}
                      >
                        <RefreshCw className="h-3 w-3" />
                        <span>刷新设备</span>
                      </button>
                    </div>
                    <select
                      aria-label="音频输出设备"
                      value={selectedAudioDeviceId}
                      onChange={(e) => {
                        void setAudioDevice(e.target.value);
                      }}
                      className="w-full rounded-lg border px-3 py-2 text-xs outline-none"
                      style={{
                        borderColor: 'var(--yg-glass-border)',
                        backgroundColor: 'var(--yg-surface-elevated)',
                        color: 'var(--yg-fg-primary)',
                      }}
                    >
                      {audioDevices.map((dev) => (
                        <option key={dev.id} value={dev.id}>
                          {dev.name}
                          {dev.supportsExclusive ? ' [支持独占]' : ''}
                        </option>
                      ))}
                    </select>
                  </div>

                  <SettingToggleRow
                    title="WASAPI / CoreAudio 独占模式（Bit-Perfect）"
                    description="绕过系统混音器以原生采样率独占输出至 DAC / 声卡（需 libmpv 原生引擎）。"
                    checked={config.playback.audioExclusiveMode}
                    onChange={(checked) => {
                      void updateSettings({ playback: { audioExclusiveMode: checked } });
                    }}
                  />

                  {/* 实验性：音频源码直通（Bitstream Passthrough） */}
                  <div
                    className="space-y-2.5 rounded-xl border p-4"
                    style={{
                      borderColor: config.playback.audioBitstreamPassthrough
                        ? 'rgba(251, 191, 36, 0.5)'
                        : 'var(--yg-glass-border)',
                      backgroundColor: 'var(--yg-subtle-fill)',
                    }}
                  >
                    <div className="flex items-center justify-between gap-4">
                      <div className="min-w-0 flex-1">
                        <div className="flex flex-wrap items-center gap-2">
                          <span className="text-xs font-semibold">
                            音频源码直通（Bitstream Passthrough）
                          </span>
                          <span className="rounded-full border border-amber-400/45 bg-amber-500/15 px-2 py-0.5 text-[10px] font-semibold text-amber-300">
                            实验性功能
                          </span>
                        </div>
                        <p
                          className="mt-1 text-[11px] leading-relaxed"
                          style={{ color: 'var(--yg-fg-muted)' }}
                        >
                          默认关闭。开启后通过 libmpv 下发{' '}
                          <code className="font-mono text-[10px]">
                            audio-spdif=ac3,eac3,truehd,dts,dts-hd
                          </code>{' '}
                          直接透传杜比与 DTS 原始码流。
                        </p>
                      </div>
                      <button
                        type="button"
                        role="switch"
                        aria-checked={config.playback.audioBitstreamPassthrough}
                        aria-label="音频源码直通（实验性功能）"
                        onClick={() => {
                          void updateSettings({
                            playback: {
                              audioBitstreamPassthrough: !config.playback.audioBitstreamPassthrough,
                            },
                          });
                        }}
                        className="relative h-5 w-9 shrink-0 rounded-full transition-colors"
                        style={{
                          backgroundColor: config.playback.audioBitstreamPassthrough
                            ? '#f59e0b'
                            : 'var(--yg-track-rail)',
                        }}
                      >
                        <span
                          className={`absolute top-0.5 h-4 w-4 rounded-full bg-white shadow transition-transform ${
                            config.playback.audioBitstreamPassthrough
                              ? 'translate-x-4'
                              : 'translate-x-0.5'
                          }`}
                        />
                      </button>
                    </div>

                    <div className="flex items-start gap-2 rounded-lg border border-amber-400/30 bg-amber-500/10 px-3 py-2 text-[11px] leading-relaxed text-amber-200">
                      <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0 text-amber-400" />
                      <span>
                        仅适用于 HDMI/光纤外接支持杜比或 DTS
                        硬解的功放/回音壁，普通耳机或音箱请保持关闭
                      </span>
                    </div>
                  </div>

                  <SettingToggleRow
                    title="无缝播放（Gapless Playback）"
                    description="消除古典乐章、演唱会与 CUE 整轨分轨切歌时的微小停顿。"
                    checked={config.playback.gaplessPlayback}
                    onChange={(checked) => {
                      void updateSettings({ playback: { gaplessPlayback: checked } });
                    }}
                  />

                  <div
                    className="flex items-center justify-between gap-4 rounded-xl border px-4 py-3"
                    style={{
                      borderColor: 'var(--yg-glass-border)',
                      backgroundColor: 'var(--yg-subtle-fill)',
                    }}
                  >
                    <div>
                      <div className="text-xs font-semibold">响度均衡（ReplayGain）</div>
                      <p className="mt-0.5 text-[11px]" style={{ color: 'var(--yg-fg-muted)' }}>
                        读取音频内嵌 ReplayGain 标签自动平衡不同专辑间的响度差异
                      </p>
                    </div>
                    <div
                      className="flex shrink-0 rounded-lg border p-0.5 text-xs"
                      style={{ borderColor: 'var(--yg-glass-border)' }}
                    >
                      {REPLAY_GAIN_OPTIONS.map((opt) => {
                        const active = config.playback.replayGainMode === opt.id;
                        return (
                          <button
                            key={opt.id}
                            type="button"
                            onClick={() => {
                              void updateSettings({
                                playback: { replayGainMode: opt.id },
                              });
                            }}
                            className="rounded-md px-2.5 py-1 font-medium transition-colors"
                            style={{
                              backgroundColor: active ? 'var(--yg-accent-soft)' : 'transparent',
                              color: active ? 'var(--yg-accent)' : 'var(--yg-fg-secondary)',
                            }}
                          >
                            {opt.label}
                          </button>
                        );
                      })}
                    </div>
                  </div>

                  <SettingToggleRow
                    title="HDR 色调映射（Tone Mapping）"
                    description="在 SDR 显示器播放 HDR10 / HLG / Dolby Vision 视频时自动映射色彩避免发灰。"
                    checked={config.playback.hdrToneMapping}
                    onChange={(checked) => {
                      void updateSettings({ playback: { hdrToneMapping: checked } });
                    }}
                  />
                </section>

                {/* 10 段参数均衡器（Parametric EQ · libmpv lavfi） */}
                <section
                  className="space-y-3 rounded-xl border p-4"
                  style={{
                    borderColor: 'var(--yg-glass-border)',
                    backgroundColor: 'var(--yg-subtle-fill)',
                  }}
                >
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div>
                      <div className="text-xs font-semibold">
                        10 段参数均衡器（Parametric EQ · libmpv lavfi）
                      </div>
                      <p className="mt-0.5 text-[11px]" style={{ color: 'var(--yg-fg-muted)' }}>
                        调节范围 -12 dB ~ +12 dB，关闭 EQ 时自动清空滤镜保持原汁直出
                      </p>
                    </div>
                    <div className="flex items-center gap-2">
                      <button
                        type="button"
                        onClick={() => applyEqPreset([0, 0, 0, 0, 0, 0, 0, 0, 0, 0])}
                        className="flex items-center gap-1 rounded-lg border px-2.5 py-1 text-[11px] transition-colors hover:brightness-110"
                        style={{
                          borderColor: 'var(--yg-glass-border)',
                          color: 'var(--yg-fg-secondary)',
                        }}
                      >
                        <RotateCcw className="h-3 w-3" />
                        <span>归零</span>
                      </button>
                      <button
                        type="button"
                        role="switch"
                        aria-checked={config.playback.eqEnabled}
                        aria-label="启用 10 段参数均衡器"
                        onClick={() => {
                          void updateSettings({
                            playback: {
                              eqEnabled: !config.playback.eqEnabled,
                              eqBands: [...normalizedEqBands],
                            },
                          });
                        }}
                        className="relative h-5 w-9 shrink-0 rounded-full transition-colors"
                        style={{
                          backgroundColor: config.playback.eqEnabled
                            ? 'var(--yg-accent)'
                            : 'var(--yg-track-rail)',
                        }}
                      >
                        <span
                          className={`absolute top-0.5 h-4 w-4 rounded-full bg-white shadow transition-transform ${
                            config.playback.eqEnabled ? 'translate-x-4' : 'translate-x-0.5'
                          }`}
                        />
                      </button>
                    </div>
                  </div>

                  {config.playback.audioBitstreamPassthrough && (
                    <p className="rounded-lg border border-amber-400/25 bg-amber-500/10 px-3 py-1.5 text-[11px] text-amber-200">
                      提示：当前已启用音频源码直通，杜比/DTS 透传流将绕过软件参数
                      EQ，由外接功放直接处理。
                    </p>
                  )}

                  {/* EQ 预设快捷栏 */}
                  <div className="flex flex-wrap gap-1.5">
                    {EQ_PRESETS.map((preset) => (
                      <button
                        key={preset.id}
                        type="button"
                        onClick={() => applyEqPreset(preset.gainsDb)}
                        className="rounded-full border px-2.5 py-1 text-[11px] transition-colors hover:brightness-110"
                        style={{
                          borderColor: 'var(--yg-glass-border)',
                          backgroundColor: 'var(--yg-surface-elevated)',
                          color: 'var(--yg-fg-secondary)',
                        }}
                      >
                        {preset.name}
                      </button>
                    ))}
                  </div>

                  {/* 10 频段滑块矩阵 */}
                  <div
                    className={`grid grid-cols-5 gap-2.5 pt-2 sm:grid-cols-10 ${
                      config.playback.eqEnabled ? '' : 'opacity-55'
                    }`}
                  >
                    {normalizedEqBands.map((band, idx) => (
                      <div
                        key={band.frequencyHz}
                        className="flex flex-col items-center gap-2 rounded-lg border px-1.5 py-2.5"
                        style={{
                          borderColor: 'var(--yg-glass-border)',
                          backgroundColor: 'var(--yg-surface-elevated)',
                        }}
                      >
                        <span
                          className="font-mono text-[10px] tabular-nums"
                          style={{
                            color:
                              Math.abs(band.gainDb) >= 0.1
                                ? 'var(--yg-accent)'
                                : 'var(--yg-fg-muted)',
                          }}
                        >
                          {band.gainDb > 0 ? `+${band.gainDb.toFixed(1)}` : band.gainDb.toFixed(1)}
                        </span>
                        <div className="flex h-24 items-center justify-center">
                          <input
                            type="range"
                            aria-label={`${formatEqFrequency(band.frequencyHz)}Hz 增益`}
                            min={-12}
                            max={12}
                            step={0.5}
                            value={band.gainDb}
                            onChange={(e) => updateEqBandGain(idx, Number(e.target.value))}
                            className="yg-range w-24 -rotate-90"
                          />
                        </div>
                        <span
                          className="font-mono text-[10px]"
                          style={{ color: 'var(--yg-fg-secondary)' }}
                        >
                          {formatEqFrequency(band.frequencyHz)}
                        </span>
                      </div>
                    ))}
                  </div>
                </section>

                {/* 基础播放策略 */}
                <section className="space-y-2.5">
                  <h4
                    className="text-[11px] font-semibold uppercase tracking-wider"
                    style={{ color: 'var(--yg-fg-muted)' }}
                  >
                    基础播放行为
                  </h4>
                  <SettingToggleRow
                    title="启动时自动播放"
                    description="重启软件恢复上次曲目后自动继续播放（若用户提前手动点歌则自动让步）。"
                    checked={config.playback.autoPlayOnStartup}
                    onChange={(checked) => {
                      void updateSettings({ playback: { autoPlayOnStartup: checked } });
                    }}
                  />
                  <SettingToggleRow
                    title="记住上次播放进度"
                    description="启动时精确恢复上次暂停或关闭前的曲目播放时间点。"
                    checked={config.playback.rememberPlaybackProgress}
                    onChange={(checked) => {
                      void updateSettings({ playback: { rememberPlaybackProgress: checked } });
                    }}
                  />
                  <SettingToggleRow
                    title="播放错误时自动跳下一首"
                    description="遇到损坏或缺失文件时自动尝试切换下一首（队列全失效时自动停播防死循环）。"
                    checked={config.playback.autoSkipOnError}
                    onChange={(checked) => {
                      void updateSettings({ playback: { autoSkipOnError: checked } });
                    }}
                  />
                  <SettingToggleRow
                    title="任务栏显示播放进度"
                    description="在桌面任务栏图标上以整数百分比节流同步当前曲目进度条。"
                    checked={config.playback.showTaskbarProgress}
                    onChange={(checked) => {
                      void updateSettings({ playback: { showTaskbarProgress: checked } });
                    }}
                  />
                  <SettingToggleRow
                    title="系统媒体中心联动（SMTC / Now Playing / MPRIS2）"
                    description="同步曲目封面与播控按钮至 Windows SMTC、macOS 播放控制中心与 Linux MPRIS2，并响应键盘硬件媒体键。"
                    checked={config.playback.enableSystemMediaControls}
                    onChange={(checked) => {
                      void updateSettings({ playback: { enableSystemMediaControls: checked } });
                    }}
                  />
                </section>
              </>
            )}

            {/* ==================== Tab 4: 11 项快捷键设置（接入 ShortcutManager） ==================== */}
            {activeTab === 'shortcuts' && (
              <>
                <div className="flex flex-wrap items-center justify-between gap-3">
                  <div className="min-w-0 flex-1">
                    <SettingToggleRow
                      title="启用全局键盘快捷键"
                      description="关闭后暂停以下 11 项自定义快捷键响应；内置 Esc 分层关闭栈始终保持生效。"
                      checked={config.shortcuts.enabled}
                      onChange={(checked) => {
                        void setShortcutsEnabled(checked);
                      }}
                    />
                  </div>
                  <button
                    type="button"
                    onClick={() => {
                      void resetShortcutsToDefaults();
                    }}
                    className="flex items-center gap-1.5 rounded-xl border px-3.5 py-2.5 text-xs font-medium transition-colors hover:brightness-110"
                    style={{
                      borderColor: 'var(--yg-glass-border)',
                      backgroundColor: 'var(--yg-subtle-fill)',
                      color: 'var(--yg-fg-primary)',
                    }}
                  >
                    <RotateCcw className="h-3.5 w-3.5" />
                    <span>恢复默认</span>
                  </button>
                </div>

                {shortcutState.lastConflict !== null && (
                  <div className="flex items-center gap-2 rounded-xl border border-red-400/40 bg-red-500/15 px-3.5 py-2.5 text-xs text-red-200">
                    <AlertTriangle className="h-4 w-4 shrink-0 text-red-400" />
                    <span>
                      快捷键{' '}
                      <code className="rounded bg-black/25 px-1.5 py-0.5 font-mono">
                        {shortcutState.lastConflict.keyCombo}
                      </code>{' '}
                      已被「{getActionLabel(shortcutState.lastConflict.conflictingAction)}
                      」占用，已拒绝覆盖并保留原绑定。
                    </span>
                  </div>
                )}

                <div className="space-y-1.5">
                  {SHORTCUT_ACTION_META.map((meta) => {
                    const binding = config.shortcuts.bindings[meta.action];
                    const isRecording = shortcutState.recordingAction === meta.action;
                    return (
                      <div
                        key={meta.action}
                        className="flex items-center justify-between gap-4 rounded-xl border px-4 py-2.5"
                        style={{
                          borderColor: isRecording ? 'var(--yg-accent)' : 'var(--yg-glass-border)',
                          backgroundColor: isRecording
                            ? 'var(--yg-accent-soft)'
                            : 'var(--yg-subtle-fill)',
                        }}
                      >
                        <div className="min-w-0 flex-1">
                          <div className="text-xs font-semibold">{meta.label}</div>
                          <div
                            className="mt-0.5 truncate text-[11px]"
                            style={{ color: 'var(--yg-fg-muted)' }}
                          >
                            {meta.description}
                          </div>
                        </div>

                        <div className="flex shrink-0 items-center gap-2">
                          <button
                            type="button"
                            onClick={() => {
                              if (isRecording) {
                                void cancelShortcutRecording();
                              } else {
                                void startShortcutRecording(meta.action);
                              }
                            }}
                            className="min-w-36 rounded-lg border px-3 py-1.5 text-center font-mono text-xs font-medium transition-colors"
                            style={{
                              borderColor: isRecording
                                ? 'var(--yg-accent)'
                                : 'var(--yg-glass-border)',
                              backgroundColor: isRecording
                                ? 'var(--yg-surface-base)'
                                : 'var(--yg-surface-elevated)',
                              color: isRecording
                                ? 'var(--yg-accent)'
                                : binding !== null
                                  ? 'var(--yg-fg-primary)'
                                  : 'var(--yg-fg-muted)',
                            }}
                          >
                            {isRecording
                              ? '请按下按键 (Esc 取消)...'
                              : (binding ?? '未绑定（点击录制）')}
                          </button>

                          <button
                            type="button"
                            disabled={binding === null}
                            title="清除此快捷键"
                            aria-label={`清除 ${meta.label} 快捷键`}
                            onClick={() => {
                              void clearShortcutBinding(meta.action);
                            }}
                            className="flex h-7 w-7 items-center justify-center rounded-lg border transition-colors hover:bg-white/10 disabled:opacity-30"
                            style={{
                              borderColor: 'var(--yg-glass-border)',
                              color: 'var(--yg-fg-secondary)',
                            }}
                          >
                            <X className="h-3.5 w-3.5" />
                          </button>
                        </div>
                      </div>
                    );
                  })}
                </div>

                <p
                  className="rounded-xl border px-3.5 py-2.5 text-[11px] leading-relaxed"
                  style={{
                    borderColor: 'var(--yg-glass-border)',
                    color: 'var(--yg-fg-muted)',
                  }}
                >
                  输入框智能放行规则：焦点位于搜索框或元数据输入框内时，不带 Ctrl/Alt 的单键及纯
                  Shift 组合将自动放行给打字输入；含 Ctrl/Alt 修饰键的组合（如 Ctrl+F）及 F1~F12
                  功能键依然全局响应。录制期间自动全局加锁，不会误触发任何播控命令。
                </p>
              </>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
