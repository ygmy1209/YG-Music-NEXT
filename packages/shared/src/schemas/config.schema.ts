import { z } from 'zod';
import { SYSTEM_ALL_PLAYLIST_ID } from '../domain/media.types.ts';

export const WindowSizePresetSchema = z.enum(['xs', 'sm', 'md', 'lg', 'xl', 'xxl', 'huge']);
export type WindowSizePreset = z.infer<typeof WindowSizePresetSchema>;

export const WINDOW_SIZE_PRESETS: Readonly<
  Record<
    WindowSizePreset,
    { readonly label: string; readonly width: number; readonly height: number }
  >
> = {
  xs: { label: '更小 (850×570)', width: 850, height: 570 },
  sm: { label: '小 (900×600)', width: 900, height: 600 },
  md: { label: '中 (1100×700)', width: 1100, height: 700 },
  lg: { label: '大 (1280×800)', width: 1280, height: 800 },
  xl: { label: '更大 (1440×900)', width: 1440, height: 900 },
  xxl: { label: '超大 (1600×1000)', width: 1600, height: 1000 },
  huge: { label: '巨大 (1760×1100)', width: 1760, height: 1100 },
};

export const FontSizePresetSchema = z.union([
  z.literal(14),
  z.literal(15),
  z.literal(16),
  z.literal(17),
  z.literal(18),
  z.literal(20),
]);
export type FontSizePreset = z.infer<typeof FontSizePresetSchema>;

export const PlayModeSchema = z.enum(['list-loop', 'single-loop', 'shuffle', 'sequential']);
export const MediaFilterModeSchema = z.enum(['all', 'audio', 'video']);
export const InsertPositionSchema = z.enum(['top', 'bottom']);
export const ReplayGainModeSchema = z.enum(['off', 'track', 'album']);

export const ShortcutActionSchema = z.enum([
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
]);
export type ShortcutAction = z.infer<typeof ShortcutActionSchema>;

export const KeybindingValueSchema = z.string().min(1).max(64).nullable();

export const ShortcutBindingsSchema = z.object({
  playPause: KeybindingValueSchema,
  seekBackward5s: KeybindingValueSchema,
  seekForward5s: KeybindingValueSchema,
  volumeUp: KeybindingValueSchema,
  volumeDown: KeybindingValueSchema,
  previousTrack: KeybindingValueSchema,
  nextTrack: KeybindingValueSchema,
  toggleQueue: KeybindingValueSchema,
  focusSearch: KeybindingValueSchema,
  minimizeWindow: KeybindingValueSchema,
  quitApp: KeybindingValueSchema,
});
export type ShortcutBindings = z.infer<typeof ShortcutBindingsSchema>;

export const DEFAULT_SHORTCUT_BINDINGS: ShortcutBindings = {
  playPause: 'Space',
  seekBackward5s: 'ArrowLeft',
  seekForward5s: 'ArrowRight',
  volumeUp: 'ArrowUp',
  volumeDown: 'ArrowDown',
  previousTrack: 'P',
  nextTrack: 'N',
  toggleQueue: 'L',
  focusSearch: 'Ctrl+F',
  minimizeWindow: null,
  quitApp: null,
};

export interface ShortcutActionMeta {
  readonly action: ShortcutAction;
  readonly label: string;
  readonly description: string;
}

export const SHORTCUT_ACTION_META: readonly ShortcutActionMeta[] = [
  { action: 'playPause', label: '播放 / 暂停', description: '切换当前曲目播放或暂停状态' },
  { action: 'seekBackward5s', label: '快退 5 秒', description: '当前播放进度向后回退 5 秒' },
  { action: 'seekForward5s', label: '快进 5 秒', description: '当前播放进度向前跳转 5 秒' },
  { action: 'volumeUp', label: '音量增加', description: '音量提高 5%' },
  { action: 'volumeDown', label: '音量降低', description: '音量降低 5%' },
  { action: 'previousTrack', label: '上一首', description: '切换至队列上一首曲目' },
  { action: 'nextTrack', label: '下一首', description: '切换至队列下一首曲目' },
  { action: 'toggleQueue', label: '播放队列', description: '展开或收起右侧播放队列抽屉' },
  { action: 'focusSearch', label: '歌单内搜索', description: '聚焦当前曲目列表顶部搜索框' },
  { action: 'minimizeWindow', label: '最小化窗口', description: '将应用窗口最小化至任务栏' },
  { action: 'quitApp', label: '退出应用', description: '保存断点并安全退出摇光音乐' },
];

export const EqBandSchema = z.object({
  frequencyHz: z.number().min(20).max(20000),
  gainDb: z.number().min(-18).max(18),
  q: z.number().min(0.1).max(12),
});
export type EqBandConfig = z.infer<typeof EqBandSchema>;

export const DEFAULT_EQ_FREQUENCIES_HZ = [
  31, 62, 125, 250, 500, 1000, 2000, 4000, 8000, 16000,
] as const;

export function createDefaultEqBands(): readonly EqBandConfig[] {
  return DEFAULT_EQ_FREQUENCIES_HZ.map((frequencyHz) => ({
    frequencyHz,
    gainDb: 0,
    q: 1.4,
  }));
}

export interface EqPresetDefinition {
  readonly id: string;
  readonly name: string;
  readonly gainsDb: readonly [
    number,
    number,
    number,
    number,
    number,
    number,
    number,
    number,
    number,
    number,
  ];
}

export const EQ_PRESETS: readonly EqPresetDefinition[] = [
  { id: 'flat', name: '平直直出', gainsDb: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0] },
  { id: 'bass', name: '低频增强', gainsDb: [5, 4.5, 3, 1.5, 0, 0, 0, 0.5, 1, 1] },
  { id: 'vocal', name: '人声清澈', gainsDb: [-1.5, -1, 0, 1.5, 3, 3.5, 2.5, 1, 0, -0.5] },
  { id: 'classical', name: '交响大厅', gainsDb: [2.5, 2, 1, 0, -0.5, -0.5, 0.5, 2, 3, 2.5] },
  { id: 'studio', name: '监听微暖', gainsDb: [1.5, 1, 0.5, 0, 0, 0.5, 1, 1.5, 1, 0.5] },
  { id: 'electronic', name: '电子律动', gainsDb: [4, 3.5, 1.5, 0, -1, 0.5, 2, 3, 3.5, 2.5] },
];

export const PlaybackSourceSchema = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('playlist'), playlistId: z.string().min(1) }),
  z.object({ kind: z.literal('album'), albumName: z.string().min(1) }),
  z.object({ kind: z.literal('artist'), artistName: z.string().min(1) }),
]);

export const PlaybackCheckpointSchema = z.object({
  currentTrackId: z.string().min(1).nullable(),
  playbackSource: PlaybackSourceSchema,
  sourceIndex: z.number().int().min(0),
  positionMs: z.number().min(0),
  durationMs: z.number().min(0),
  volume: z.number().min(0).max(100),
  muted: z.boolean(),
  playMode: PlayModeSchema,
  mediaFilter: MediaFilterModeSchema,
  updatedAt: z.number().int().min(0),
});
export type PlaybackCheckpoint = z.infer<typeof PlaybackCheckpointSchema>;

export const AppConfigSchema = z.object({
  schemaVersion: z.literal(1),
  general: z.object({
    enableAnimations: z.boolean(),
    randomModalAnimation: z.boolean(),
    transitionEffectId: z.string().min(1),
    minimizeToTrayOnClose: z.boolean(),
    themeId: z.string().min(1),
    windowSizePreset: WindowSizePresetSchema,
    fontSizePx: FontSizePresetSchema,
    fontFamily: z.string().min(1),
  }),
  playback: z.object({
    autoPlayOnStartup: z.boolean(),
    rememberPlaybackProgress: z.boolean(),
    autoSkipOnError: z.boolean(),
    showTaskbarProgress: z.boolean(),
    audioOutputDeviceId: z.string().min(1),
    audioExclusiveMode: z.boolean(),
    /** 实验性功能：开启后通过 libmpv audio-spdif 透传 AC-3/E-AC-3/TrueHD/DTS 源码，仅适用于外接功放/回音壁 */
    audioBitstreamPassthrough: z.boolean().default(false),
    gaplessPlayback: z.boolean(),
    replayGainMode: ReplayGainModeSchema,
    hdrToneMapping: z.boolean(),
    enableSystemMediaControls: z.boolean(),
    eqEnabled: z.boolean(),
    eqBands: z.array(EqBandSchema).max(31),
  }),
  list: z.object({
    insertPosition: InsertPositionSchema,
  }),
  shortcuts: z.object({
    enabled: z.boolean(),
    bindings: ShortcutBindingsSchema,
  }),
  checkpoint: PlaybackCheckpointSchema,
});
export type AppConfig = z.infer<typeof AppConfigSchema>;

export function createDefaultAppConfig(nowMs = 0): AppConfig {
  return {
    schemaVersion: 1,
    general: {
      enableAnimations: true,
      randomModalAnimation: true,
      transitionEffectId: 'crossfade',
      minimizeToTrayOnClose: false,
      themeId: 'cyan-mist',
      windowSizePreset: 'md',
      fontSizePx: 16,
      fontFamily: 'default',
    },
    playback: {
      autoPlayOnStartup: false,
      rememberPlaybackProgress: true,
      autoSkipOnError: false,
      showTaskbarProgress: true,
      audioOutputDeviceId: 'default',
      audioExclusiveMode: false,
      audioBitstreamPassthrough: false,
      gaplessPlayback: true,
      replayGainMode: 'off',
      hdrToneMapping: true,
      enableSystemMediaControls: true,
      eqEnabled: false,
      eqBands: [],
    },
    list: {
      insertPosition: 'top',
    },
    shortcuts: {
      enabled: true,
      bindings: { ...DEFAULT_SHORTCUT_BINDINGS },
    },
    checkpoint: {
      currentTrackId: null,
      playbackSource: { kind: 'playlist', playlistId: SYSTEM_ALL_PLAYLIST_ID },
      sourceIndex: 0,
      positionMs: 0,
      durationMs: 0,
      volume: 80,
      muted: false,
      playMode: 'list-loop',
      mediaFilter: 'all',
      updatedAt: nowMs,
    },
  };
}
