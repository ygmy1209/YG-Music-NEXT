# 摇光音乐 · YG-Music-NEXT

> 跨平台开源极客级本地音视频播放器与高响应曲库管理系统（Windows / macOS / Linux Wayland & X11 · **GPL-3.0-or-later**）

YG-Music-NEXT 基于 **Electron + React 19 + Rust (`napi-rs`) + `libmpv` + SQLite WAL** 打造，坚持**先核后壳、严格分层单向依赖、零播前转码直解**与**克制玻璃拟态**视觉规范，既满足发烧友对全格式无损 / 杜比全景声 / HDR 视频的直出需求，也兼顾万级曲库的 60fps 流畅浏览体验。

---

## 核心特性

### 1. 全格式音视频原生直解（`libmpv` · 零播前转码）
- **真全格式覆盖**：原生直解 FLAC / ALAC / APE / WAV / DSD (`.dsf`/`.dff`) / MP3 / Opus / AAC / M4A、**杜比全景声（E-AC-3 JOC / AC-3 / TrueHD）**，以及 MP4 / MKV / WebM / HEVC / AV1 / HDR10 / HLG / Dolby Vision 视频。
- **内置降级兜底**：运行期自动探测 `libmpv` 动态库；若本机尚未准备 `libmpv`，无感切换至 `WebMediaFallbackAdapter`，永不白屏崩溃。
- **发烧友音频管线**：
  - 实时音频输出设备热切换（WASAPI / CoreAudio / PipeWire / PulseAudio / ALSA）
  - **WASAPI / CoreAudio 独占模式（Bit-Perfect）**
  - **实验性音频源码直通（Bitstream Passthrough）**：默认关闭，开启后通过 `libmpv` `audio-spdif=ac3,eac3,truehd,dts,dts-hd` 透传原始杜比 / DTS 码流至外接功放或回音壁
  - **无缝播放（Gapless）**、**响度均衡（ReplayGain Track/Album）**、**HDR 色调映射（Tone Mapping）**
  - **10 段参数均衡器（Parametric EQ · `libmpv lavfi`）**，关闭时清空滤镜保持 Bit-Perfect 原汁直出
- **多轨与歌词**：播放中实时切换多音轨（`aid`）与内封/外挂 ASS/SRT 字幕（`sid`）；支持逐字增强 LRC 卡拉 OK 高亮、双语翻译对齐与点击跳播。

### 2. Rust 原生曲库引擎与实时目录监控
- **`packages/native`（Rust 2024 + `napi-rs v3`）**：
  - `jwalk` 并行目录扫描与 `lofty` 无损标签 / 封面 / 内嵌歌词直读直写
  - `CUE` 整轨虚拟分轨解析（时间区间精准直播与独立分轨入库）
  - `BLAKE3` 专辑封面内容哈希去重缓存
  - **`notify` 跨平台后台目录监控（Watch Folders）**：在设置中心增删/启停监控目录，自动防抖捕获本地文件增删并增量同步至曲库
- **SQLite WAL + Drizzle ORM + 预计算中文拼音排序键**：
  - 严格双归属模型（所有导入曲目进入「全部歌曲」并同步归属当前歌单）、O(1) 浮点 `position_rank` 顶/底部插入
  - TanStack Virtual 万级虚拟列表、三态列排序、Ctrl/Shift/Ctrl+A 组合多选与窗口失焦防粘连
  - 三段式歌单内搜索浮层（实时预览不抖动主列表、200ms 失焦缓冲、定位 3 秒高亮、Enter 快照筛选）
  - 专辑 / 歌手二级聚合视图与异步 Epoch 防串台状态机

### 3. 轻量可扩展主题与过场动效
- **纯 JSON 配置主题引擎**：所有色彩、透明度、微高光边框与圆角均由 Design Tokens 驱动，支持 Zod 严格校验的自定义 JSON 主题导入 / 导出（内置 5 套预设含深浅双模式）。
- **OKLCH 对比度约束动态氛围取色**：从当前播放封面实时提取主色并约束明度与彩度，仅作用于舞台晕染与强调色，绝不牺牲文字可读性。
- **清单式过场动画（`transitions/registry.ts`）**：切歌/切视频转场采用纯清单注册扩展，并统一服从全局「显示动画效果」一票否决开关。

### 4. 三端深度桌面集成
- **系统托盘与窗口生命周期**：跨平台系统托盘动态菜单（当前曲目/播控/显隐/彻底退出）、单实例防多开、7 档居中窗口尺寸预设、全屏→最大化平滑衔接、关闭最小化到托盘拦截。
- **Windows 任务栏增强**：任务栏整数百分比节流进度条（区分播放/暂停态）+ 任务栏缩略图播控按钮（`setThumbarButtons`）。
- **三端系统媒体中心（SMTC / Now Playing / MPRIS2）**：通过渲染层非静音超低幅值 10s PCM WAV 保活锚点 + `MediaSession` 双向桥接，即使音频由 `libmpv` 独立输出，也能在 Windows SMTC、macOS 播放控制中心与 Linux MPRIS2 稳定展示封面/进度并响应键盘硬件媒体键。
- **真实本机字体枚举**：跨平台原生读取本机已安装字体族，在外观设置中即时筛选切换。

---

## 分层架构

严格遵守**分层单向依赖**与**单一收口**，核心状态机与领域规则零 Electron / React / DOM 依赖：

```mermaid
flowchart LR
  Renderer["Renderer (React 19 + Tailwind v4 + Zustand)"] --> Preload["Preload (Sandboxed Typed ContextBridge)"]
  Preload --> MainRuntime["DesktopAppRuntime (Composition Root)"]
  MainRuntime --> Core["@yg-music/core (Headless State Machines & Ports)"]
  Core --> Shared["@yg-music/shared (Zod Schemas & Domain Types)"]
  MainRuntime --> Adapters["Host Adapters (SQLite WAL / Config / libmpv / DesktopHost)"]
  Adapters --> Native["@yg-music/native (Rust napi-rs: libmpv, lofty, jwalk, notify, blake3)"]
```

```text
YG-Music-NEXT/
├── packages/
│   ├── shared/          # Zod 契约、Design Tokens 主题 Schema、领域基础类型
│   ├── core/            # 无界面核心层（Headless Core）：抽象 Ports、纯领域规则、状态机与单测
│   └── native/          # Rust napi-rs 原生引擎：libmpv FFI、lofty 元数据、jwalk 扫描、notify 监控
├── apps/
│   └── desktop/         # Electron 桌面壳（main 适配层 / preload 白名单桥接 / renderer React 19 视图）
├── scripts/             # 一键校验、libmpv 自动准备、图标生成、打包资源装配与双模式冒烟脚本
└── .github/workflows/   # ci.yml（日常轻量化检查）与 release.yml（v* 标签三端打包发布）
```

---

## 快速开始（本地开发）

### 环境要求
- **Node.js** `>= 22.12.0`（推荐 `24.x`）
- **pnpm** `>= 10.0.0`（仓库已通过 `packageManager` 固定 `pnpm@11.28.5`）
- **Rust / Cargo**（构建 `packages/native` 原生引擎；未安装时可先运行 TS 层检查与 WebMedia 兜底模式）

### 1. 安装依赖与构建原生引擎
```bash
pnpm install
pnpm --filter @yg-music/native run build:debug
```

### 2. 准备 `libmpv` 动态库（推荐）
- **Windows**（自动从 `shinchiro/mpv-winbuild-cmake` 下载并解压至 gitignored `tmp/libmpv/`）：
  ```bash
  pnpm run setup:libmpv
  ```
- **macOS**：
  ```bash
  brew install mpv
  ```
- **Linux**：
  ```bash
  # Ubuntu / Debian
  sudo apt install libmpv2
  # Arch Linux
  sudo pacman -S mpv
  # Fedora
  sudo dnf install mpv-libs
  ```

### 3. 启动桌面应用
```bash
pnpm run dev
```

---

## 工程校验与打包命令

| 命令 | 说明 |
| --- | --- |
| `pnpm run check` | 一键全量校验：Biome 静态检查 → TypeScript 全工作区严格类型检查 → Vitest 无头集成测试 → Rust fmt/clippy/test |
| `pnpm run check:native -- --strict` | 严格校验 Rust 原生引擎（`cargo fmt --check` + `cargo clippy -- -D warnings` + `cargo test`） |
| `pnpm run build:desktop` | 构建 Electron `main` / `preload` / `renderer` 生产产物 |
| `pnpm run smoke:desktop` | Electron 实机双模式冒烟测试（`libmpv` 原生直解 + `web-media-fallback` 兜底模式） |
| `pnpm run package:dir` | 本地无签名打包为解压目录产物（输出至 `tmp/dist/`，用于快速验证打包完整性） |
| `pnpm run package:win` | 打包 Windows `x64` NSIS 安装包与 Portable 免安装单文件 |
| `pnpm run package:mac` | 打包 macOS DMG 安装镜像 |
| `pnpm run package:linux` | 打包 Linux AppImage 与 `.deb`（声明依赖系统 `libmpv2 \| libmpv1`） |

---

## 开源协议与分发说明

本项目基于 **[GNU General Public License v3.0 or later (GPL-3.0-or-later)](LICENSE)** 开源发布。

- **Windows / macOS** 官方 Release 产物在附带 `libmpv` 动态库分发时完整包含 `LICENSE` 声明，完全遵循 `libmpv` / FFmpeg GPLv3 兼容协议要求。
- **Linux `.deb`** 安装包优先动态链接发行版仓库中的 `libmpv2` / `libmpv1`，减小安装包体积并便于系统安全更新。
- 欢迎通过 Issue / Pull Request 贡献新主题 JSON 配置、过场动画效果或跨平台兼容改进！
