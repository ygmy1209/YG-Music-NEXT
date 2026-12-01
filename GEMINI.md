# 摇光音乐 — 开发与架构规范

## 1. 开发节奏与工程基线
- **先核后壳，小步验证**：优先搭建“无界面核心层（Headless Core）”与自动化测试脚手架（Harness），验证曲库、歌单、播放队列、搜索、多选与断点恢复等核心状态机后，再快速接入极简可播界面，随后分阶段迭代高阶交互与视觉动效。
- **开局即建 Harness**：项目初始化阶段必须同步建立一键校验流程（静态检查、单元测试、无头集成测试）以及最小化本地测试夹具（极小音频/视频样本、模拟元数据、损坏配置文件样本）。核心逻辑每完成一个功能必须跑通测试再进入下一步。

## 2. 分层架构与运行边界隔离
严格执行**分层单向依赖**与**单一收口**，根据桌面端框架清晰划分运行边界（界面渲染层、受控桥接层、无头核心业务层、本地宿主适配层与 Rust 原生引擎层）：
1. **单向依赖规则**：
   - `界面视图层 (apps/desktop/src/renderer)` → `受控桥接层 (apps/desktop/src/preload)` → `应用状态与用例编排层 (packages/core)` → `纯领域规则层 (packages/core)`
   - `应用状态与用例编排层 (packages/core)` → `抽象能力端口 (packages/core/src/ports)` ← `本地宿主/基础设施适配层 (apps/desktop/src/main & packages/native)`
   - 禁止在视图层编写复杂业务规则；禁止界面层越过桥接/适配层直接访问磁盘、系统进程或底层配置；禁止底层模块反向依赖界面层；禁止 `packages/core` 引入任何 Electron、React、DOM 或平台专属 API。
2. **单一收口原则**：所有本地与外部系统能力必须封装为独立适配器统一收口，禁止在业务或界面代码中散落裸调用：
   - 本地文件并行扫描、目录增量监听、SQLite 曲库存储、CUE 虚拟分轨与无损元数据直写（`Library & Metadata Adapter`）
   - 基于 `libmpv` 的全格式音视频原生直解（零播前转码缓存）、GPU 零拷贝共享纹理渲染、多音轨/ASS 字幕切换、发烧友音频管线（独占 Bit-Perfect、Gapless、ReplayGain、参数 EQ）与音频输出设备路由（`MediaPlayback Adapter`）
   - 基于 `libmpv` / `libavformat` 的音视频流技术参数深层探测与轨道信息检视（`MediaProbe Adapter`，彻底取代旧版播前后台转码缓存）
   - 应用配置原子双备份持久化（Write-Ahead Backup + Zod 校验）与损坏自动恢复（`ConfigStorage Adapter`）
   - 窗口生命周期、系统托盘、任务栏进度、系统字体枚举与三端媒体中心集成 SMTC / Now Playing / MPRIS2（`DesktopHost Adapter`）

## 3. 轻量模块化与防过度设计
面向未来的开源协作与用户自定义需求，采用**“纯配置 + 轻量目录清单”**的方式解耦扩展功能，**严禁**在前期引入重型动态插件系统或脚本沙箱：
- **主题系统（纯配置驱动）**：
  - 所有颜色、透明度、边框高光、圆角与阴影均抽离为语义化变量（Design Tokens），界面组件不写死色值。
  - 每个主题是一份独立的结构化 JSON 配置文件（通过 `Zod` 校验，支持内置预设与用户导入/导出自定义配置），社区新增或用户自制主题无需修改业务代码。
- **过场动画（轻量清单式扩展）**：
  - 将播放详情页切换歌曲/视频时的转场效果拆分为独立的小模块，统一在单一清单文件（Registry）中登记 ID、名称与实现；设置页与播放页自动读取该清单。
  - 后续新增动画只需“新增文件 + 清单登记”，不改动播放器主逻辑；所有动画统一服从全局“显示动画效果”开关，关闭时自动无过渡切换。

## 4. 依赖注入（DI）与测试取舍
- **用 DI 支撑单元测试**：所有核心服务与状态机必须通过构造函数或参数注入外部依赖（存储、时钟/定时器、流探测与元数据服务、播放引擎、宿主环境），严禁在业务逻辑内写死全局单例，确保单元测试可通过内存替身（Fake/Mock）高速运行。
- **测逻辑，不测接线**：
  - **重点覆盖**：双归属与去重规则、插入位置、同名歌单拦截、三段式搜索状态流转、三态排序、组合多选锚点与失焦防粘连、播放模式与媒体筛选联动、启动断点恢复与用户抢先点歌让步、快速切换防异步串台、快捷键冲突拦截与输入框放行、配置损坏回退备份。
  - **避免冗余**：不写脆弱的视觉样式快照测试，不为纯参数透传的胶水层编写重复单测。

## 5. 视觉风格与渲染规范
整体采用现代克制的**“轻量磨砂 + 氛围模糊 + 高光微边框”**设计，兼顾多端一致与高频刷新流畅度：
1. **玻璃质感克制使用**：仅用于顶栏、弹窗、悬浮胶囊等小面积静止元素，使用轻量 `backdrop-filter`（blur 10~14px）、低透明度半透明底色、1px 微弱高光边框（rgba 白边）与细腻内阴影高光，不做大面积重度实时模糊。
2. **主内容区与高频滚动列表**：保持干净的纯色或低对比度静态渐变底；局部特色卡片可使用静态氛围模糊（Ambient Blur）配左侧压暗过渡层（Scrim），确保文字高对比度与滚动 60fps 流畅。
3. **整体质感克制**：圆角柔和、层级分明，避免花哨霓虹与过度阴影；动态氛围取色（OKLCH 约束明度/对比度）需平滑过渡且不影响文字可读性。

## 6. 开发时文件放置
测试的东西和杂七杂八的东西一律放在 `/tmp`（仓库内 `tmp/`）文件夹里。测试夹具与临时运行产物统一生成于 `tmp/test-fixtures/`，不得污染源码目录或仓库根目录。

## 7. 项目价值观
- 我们注重性能、兼容、分层架构。
- 不要被“@tmp/功能需求文档.md”影响，文档里的想法比较老旧，只需关注功能实现和用户操作逻辑，你需要有自己的想法，可以不遵循“@tmp/功能需求文档.md”的技术方案和不合理的要求。
- 各个技术栈要按照官方文档规范来写代码。
- 由你全程自动管理 Git。

## 8. 最终技术栈、分层目录与一键校验基线

### 8.1 确认技术选型（GPL-3.0-or-later）
- **包管理与工程化**：`pnpm workspaces` + `TypeScript` (Strict Mode) + `Biome` + `Vitest` + `Playwright (_electron)`
- **桌面底座与视频渲染**：`Electron` + `electron-vite` + `libmpv` (`vo=gpu-next` + GPU 零拷贝 `sharedTexture` 渲染到 Canvas)
- **原生扩展层**：`Rust` (`napi-rs`) + `lofty`（无损标签/封面/歌词直写）+ `jwalk` + `notify`（目录监控）+ `blake3`（封面哈希去重）+ 原生 PCM FFT 频谱采样
- **数据与配置**：`SQLite` (`better-sqlite3` WAL 模式 + `Drizzle ORM`) 管曲库与 CUE 分轨；原子双备份 `JSON` + `Zod` 管配置、快捷键、主题与播放断点
- **前端视图与动效**：`React 19` + `Tailwind CSS v4` + `Zustand (Vanilla)` + `TanStack Virtual` + `Base UI` / `Radix` + `Motion`

### 8.2 分层目录结构
```text
YG-Music-NEXT/
├── packages/
│   ├── shared/          # Zod 契约、主题 Design Tokens Schema、领域基础类型（零副作用）
│   ├── core/            # 无界面核心层（Headless Core）：抽象 Ports、纯领域规则、状态机、Fake 替身与单测
│   └── native/          # Rust napi-rs 原生引擎：libmpv 桥接、lofty 元数据读写、并行扫描与目录监控
├── apps/
│   └── desktop/         # Electron 桌面壳（main 适配层 / preload 白名单桥接 / renderer React 19 视图）
├── scripts/             # 一键校验与工程辅助脚本（自动兼容本机缺失 Cargo 的场景）
└── tmp/                 # 本地临时文件、测试夹具（tmp/test-fixtures/）与样本媒体（已 gitignore）
```

### 8.3 一键校验命令
- `pnpm run check`：一键全量校验（`Biome` 静态与格式检查 → `TypeScript` 全工作区严格类型检查 → `Vitest` 单元与无头集成测试 → 若已安装 Cargo 则自动执行 `cargo test` & `cargo clippy`）
- `pnpm run lint`：仅执行 Biome 静态检查与导入/格式校验
- `pnpm run lint:fix`：自动修复可安全修复的格式与导入排序问题
- `pnpm run typecheck`：全工作区 `tsc` 严格类型检查
- `pnpm run test`：运行 `Vitest` 单元与无头集成测试套件
- `pnpm run check:native`：独立校验 Rust 原生引擎（`cargo fmt --check` + `cargo clippy` + `cargo test`，未安装 Cargo 时给出安装提示而不阻塞 TS 校验）
