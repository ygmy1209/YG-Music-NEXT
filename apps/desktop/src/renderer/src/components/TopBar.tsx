import {
  Cpu,
  Disc3,
  FilePlus2,
  FolderPlus,
  Library,
  Minus,
  MonitorPlay,
  Settings,
  Square,
  X,
} from 'lucide-react';
import { useDesktopStore } from '../store/use-desktop-store.ts';

export function TopBar() {
  const snapshot = useDesktopStore((s) => s.snapshot);
  const viewMode = useDesktopStore((s) => s.viewMode);
  const importing = useDesktopStore((s) => s.importing);
  const setViewMode = useDesktopStore((s) => s.setViewMode);
  const importFiles = useDesktopStore((s) => s.importFiles);
  const importFolder = useDesktopStore((s) => s.importFolder);
  const openSettingsModal = useDesktopStore((s) => s.openSettingsModal);

  const engine = snapshot?.engine;
  const isLibmpv = engine?.backend === 'libmpv';

  return (
    <header className="yg-drag-region yg-glass-surface relative z-20 flex h-13 shrink-0 items-center justify-between border-b px-4">
      <div className="flex items-center gap-3">
        <div
          className="flex h-7 w-7 items-center justify-center rounded-lg"
          style={{ backgroundColor: 'var(--yg-accent-soft)', color: 'var(--yg-accent)' }}
        >
          <Disc3 className="h-4 w-4" />
        </div>
        <div className="flex items-baseline gap-2">
          <span className="text-sm font-semibold tracking-wide">摇光音乐</span>
          <span className="text-[11px]" style={{ color: 'var(--yg-fg-muted)' }}>
            YG-Music-NEXT
          </span>
        </div>

        <div
          className="yg-no-drag ml-2 flex items-center gap-1 rounded-lg p-0.5"
          style={{ backgroundColor: 'var(--yg-surface-elevated)' }}
        >
          <button
            type="button"
            onClick={() => setViewMode('library')}
            className="flex items-center gap-1.5 rounded-md px-2.5 py-1 text-xs font-medium transition-colors"
            style={{
              backgroundColor: viewMode === 'library' ? 'var(--yg-surface-active)' : 'transparent',
              color: viewMode === 'library' ? 'var(--yg-fg-primary)' : 'var(--yg-fg-secondary)',
            }}
          >
            <Library className="h-3.5 w-3.5" />
            <span>曲库</span>
          </button>
          <button
            type="button"
            onClick={() => setViewMode('stage')}
            className="flex items-center gap-1.5 rounded-md px-2.5 py-1 text-xs font-medium transition-colors"
            style={{
              backgroundColor: viewMode === 'stage' ? 'var(--yg-surface-active)' : 'transparent',
              color: viewMode === 'stage' ? 'var(--yg-fg-primary)' : 'var(--yg-fg-secondary)',
            }}
          >
            <MonitorPlay className="h-3.5 w-3.5" />
            <span>播放舞台</span>
          </button>
        </div>
      </div>

      <div className="yg-no-drag flex items-center gap-2">
        <div
          title={
            isLibmpv
              ? `libmpv 动态库：${engine?.libraryPath ?? ''}`
              : (engine?.fallbackReason ?? 'WebMedia 兜底模式')
          }
          className="flex items-center gap-1.5 rounded-full border px-2.5 py-1 text-[11px]"
          style={{
            borderColor: 'var(--yg-glass-border)',
            backgroundColor: isLibmpv ? 'var(--yg-accent-soft)' : 'rgba(255,255,255,0.06)',
            color: isLibmpv ? 'var(--yg-accent)' : 'var(--yg-fg-secondary)',
          }}
        >
          <Cpu className="h-3 w-3" />
          <span>
            {isLibmpv
              ? `libmpv ${engine?.apiVersion ?? ''} 原生直解`
              : 'WebMedia 兜底（运行 setup:libmpv 解锁全格式）'}
          </span>
        </div>

        <button
          type="button"
          disabled={importing}
          onClick={() => {
            void importFiles();
          }}
          className="flex items-center gap-1.5 rounded-lg border px-2.5 py-1.5 text-xs transition-colors hover:brightness-110 disabled:opacity-50"
          style={{
            borderColor: 'var(--yg-glass-border)',
            backgroundColor: 'var(--yg-surface-elevated)',
            color: 'var(--yg-fg-primary)',
          }}
        >
          <FilePlus2 className="h-3.5 w-3.5" />
          <span>导入文件</span>
        </button>

        <button
          type="button"
          disabled={importing}
          onClick={() => {
            void importFolder();
          }}
          className="flex items-center gap-1.5 rounded-lg border px-2.5 py-1.5 text-xs transition-colors hover:brightness-110 disabled:opacity-50"
          style={{
            borderColor: 'var(--yg-glass-border)',
            backgroundColor: 'var(--yg-surface-elevated)',
            color: 'var(--yg-fg-primary)',
          }}
        >
          <FolderPlus className="h-3.5 w-3.5" />
          <span>导入目录</span>
        </button>

        <button
          type="button"
          title="打开设置中心"
          aria-label="设置中心"
          onClick={() => {
            openSettingsModal();
          }}
          className="flex h-8 w-8 items-center justify-center rounded-lg border transition-colors hover:brightness-110"
          style={{
            borderColor: 'var(--yg-glass-border)',
            backgroundColor: 'var(--yg-surface-elevated)',
            color: 'var(--yg-fg-secondary)',
          }}
        >
          <Settings className="h-3.5 w-3.5" />
        </button>

        <div
          className="ml-2 flex items-center gap-1 border-l pl-2"
          style={{ borderColor: 'var(--yg-glass-border)' }}
        >
          <button
            type="button"
            aria-label="最小化"
            onClick={() => {
              void window.ygMusic.minimizeWindow();
            }}
            className="flex h-7 w-7 items-center justify-center rounded-md transition-colors hover:bg-white/10"
            style={{ color: 'var(--yg-fg-secondary)' }}
          >
            <Minus className="h-3.5 w-3.5" />
          </button>
          <button
            type="button"
            aria-label="最大化"
            onClick={() => {
              void window.ygMusic.toggleMaximizeWindow();
            }}
            className="flex h-7 w-7 items-center justify-center rounded-md transition-colors hover:bg-white/10"
            style={{ color: 'var(--yg-fg-secondary)' }}
          >
            <Square className="h-3 w-3" />
          </button>
          <button
            type="button"
            aria-label="关闭窗口"
            onClick={() => {
              void window.ygMusic.closeWindow();
            }}
            className="flex h-7 w-7 items-center justify-center rounded-md transition-colors hover:bg-red-500/80 hover:text-white"
            style={{ color: 'var(--yg-fg-secondary)' }}
          >
            <X className="h-3.5 w-3.5" />
          </button>
        </div>
      </div>
    </header>
  );
}
