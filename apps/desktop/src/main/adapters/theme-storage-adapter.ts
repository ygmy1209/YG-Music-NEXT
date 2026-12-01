import { existsSync } from 'node:fs';
import { mkdir, readdir, readFile, rename, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import {
  BUILTIN_THEMES,
  DEFAULT_CYAN_THEME,
  findBuiltinTheme,
  type ThemeConfig,
  ThemeConfigSchema,
} from '@yg-music/shared';

export interface ThemeImportOutcome {
  readonly ok: boolean;
  readonly theme: ThemeConfig | null;
  readonly error: string | null;
}

export interface ThemeDeleteOutcome {
  readonly ok: boolean;
  readonly error: string | null;
}

/**
 * 纯 JSON 主题配置存储适配器（遵循 GEMINI.md 轻量纯配置规范，禁止任何脚本或插件沙箱）：
 * - 统一管理内置主题预设与 `<userData>/themes/*.json` 自定义主题；
 * - 所有外部导入与磁盘读取严格经过 ThemeConfigSchema (Zod) 校验，磨砂模糊半径限制在 8~16px；
 * - 内置主题 ID 受保护不可覆盖或删除。
 */
export class ThemeStorageAdapter {
  public readonly themesDir: string;
  private customThemes: ThemeConfig[] = [];

  public constructor(themesDir: string) {
    this.themesDir = themesDir;
  }

  public async loadCustomThemes(): Promise<readonly ThemeConfig[]> {
    if (!existsSync(this.themesDir)) {
      this.customThemes = [];
      return this.customThemes;
    }

    const entries = await readdir(this.themesDir, { withFileTypes: true }).catch(() => []);
    const loaded: ThemeConfig[] = [];
    const seenIds = new Set<string>(BUILTIN_THEMES.map((t) => t.id));

    for (const entry of entries) {
      if (!entry.isFile() || !entry.name.toLowerCase().endsWith('.json')) {
        continue;
      }
      const fullPath = join(this.themesDir, entry.name);
      try {
        const raw = await readFile(fullPath, 'utf8');
        const json: unknown = JSON.parse(raw);
        const parsed = ThemeConfigSchema.safeParse(json);
        if (!parsed.success || seenIds.has(parsed.data.id)) {
          continue;
        }
        seenIds.add(parsed.data.id);
        loaded.push(parsed.data);
      } catch {
        // 损坏的自定义主题 JSON 静默跳过，避免影响应用启动
      }
    }

    loaded.sort((a, b) => a.name.localeCompare(b.name, 'zh-Hans-CN'));
    this.customThemes = loaded;
    return this.customThemes;
  }

  public listAllThemes(): readonly ThemeConfig[] {
    return [...BUILTIN_THEMES, ...this.customThemes];
  }

  public listCustomThemeIds(): readonly string[] {
    return this.customThemes.map((t) => t.id);
  }

  public resolveTheme(themeId: string): ThemeConfig {
    return (
      findBuiltinTheme(themeId) ??
      this.customThemes.find((t) => t.id === themeId) ??
      DEFAULT_CYAN_THEME
    );
  }

  public async importThemeFromJson(rawJson: string): Promise<ThemeImportOutcome> {
    let parsedJson: unknown;
    try {
      parsedJson = JSON.parse(rawJson);
    } catch {
      return {
        ok: false,
        theme: null,
        error: '主题文件不是有效的 JSON 格式，请检查语法后重试',
      };
    }

    const validation = ThemeConfigSchema.safeParse(parsedJson);
    if (!validation.success) {
      const firstIssue = validation.error.issues[0];
      const fieldPath = firstIssue?.path.join('.') || 'root';
      return {
        ok: false,
        theme: null,
        error: `主题配置 Zod 校验未通过（${fieldPath}: ${firstIssue?.message ?? '格式不合法'}）`,
      };
    }

    const theme = validation.data;
    if (findBuiltinTheme(theme.id) !== undefined) {
      return {
        ok: false,
        theme: null,
        error: `内置主题 ID「${theme.id}」受保护不可覆盖，请修改 JSON 中的 id 字段后重新导入`,
      };
    }

    await mkdir(this.themesDir, { recursive: true });
    const targetPath = join(this.themesDir, `${theme.id}.json`);
    const tempPath = `${targetPath}.tmp`;
    const serialized = `${JSON.stringify(theme, null, 2)}\n`;
    await writeFile(tempPath, serialized, 'utf8');
    await rename(tempPath, targetPath);

    const existingIdx = this.customThemes.findIndex((item) => item.id === theme.id);
    if (existingIdx >= 0) {
      this.customThemes[existingIdx] = theme;
    } else {
      this.customThemes.push(theme);
      this.customThemes.sort((a, b) => a.name.localeCompare(b.name, 'zh-Hans-CN'));
    }

    return { ok: true, theme, error: null };
  }

  public async deleteCustomTheme(themeId: string): Promise<ThemeDeleteOutcome> {
    if (findBuiltinTheme(themeId) !== undefined) {
      return { ok: false, error: '内置预设主题受保护，无法删除' };
    }
    const existing = this.customThemes.find((t) => t.id === themeId);
    if (existing === undefined) {
      return { ok: false, error: '未找到对应的自定义主题' };
    }

    const targetPath = join(this.themesDir, `${themeId}.json`);
    await rm(targetPath, { force: true });
    this.customThemes = this.customThemes.filter((t) => t.id !== themeId);
    return { ok: true, error: null };
  }

  public serializeTheme(themeId: string): string {
    const theme = this.resolveTheme(themeId);
    return `${JSON.stringify(theme, null, 2)}\n`;
  }
}
