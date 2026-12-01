import { execFile } from 'node:child_process';
import { existsSync, readdirSync } from 'node:fs';
import { homedir } from 'node:os';
import { basename, extname, join } from 'node:path';
import { promisify } from 'node:util';

const execFileAsync = promisify(execFile);

const WINDOWS_FONT_REG_KEYS = [
  'HKLM\\SOFTWARE\\Microsoft\\Windows NT\\CurrentVersion\\Fonts',
  'HKCU\\SOFTWARE\\Microsoft\\Windows NT\\CurrentVersion\\Fonts',
] as const;

const FONT_FILE_EXTS = new Set(['.ttf', '.otf', '.ttc', '.otc', '.woff2']);

const STYLE_SUFFIX_REGEX =
  /\s+(?:Extra\s*Light|Ultra\s*Light|Semi\s*Light|Semi\s*Bold|Demi\s*Bold|Extra\s*Bold|Ultra\s*Bold|Bold\s+Italic|Bold\s+Oblique|Light\s+Italic|Medium\s+Italic|Semibold\s+Italic|Regular|Normal|Medium|Bold|Italic|Oblique|Light|Thin|Black|Heavy|Condensed|Narrow|Extended|Expanded)+$/i;

const FORMAT_TAG_REGEX = /\s*\((?:TrueType|OpenType|All\s+res|VGA\s+res|8514a\s+res)[^)]*\)\s*$/i;

function normalizeSingleFontFamily(raw: string): string | null {
  let cleaned = raw.trim().replace(/^["']+|["']+$/g, '');
  if (cleaned.length === 0 || cleaned.startsWith('@') || cleaned.startsWith('.')) {
    return null;
  }

  cleaned = cleaned.replace(FORMAT_TAG_REGEX, '').trim();
  // 连续去除尾部字重/斜体修饰，保留真正字体族名称（如 "Segoe UI Variable Display Semibold" -> "Segoe UI Variable Display"）
  for (let pass = 0; pass < 3; pass += 1) {
    const stripped = cleaned.replace(STYLE_SUFFIX_REGEX, '').trim();
    if (stripped.length === 0 || stripped === cleaned) {
      break;
    }
    cleaned = stripped;
  }

  if (cleaned.length === 0 || cleaned.length > 80) {
    return null;
  }
  return cleaned;
}

/**
 * 清洗、去重并按中文/英文习惯排序本机字体族列表。
 */
export function sanitizeSystemFonts(rawNames: readonly string[]): readonly string[] {
  const seen = new Map<string, string>();
  for (const item of rawNames) {
    const normalized = normalizeSingleFontFamily(item);
    if (normalized === null) {
      continue;
    }
    const key = normalized.toLowerCase();
    if (!seen.has(key)) {
      seen.set(key, normalized);
    }
  }

  const collator = new Intl.Collator('zh-CN', { sensitivity: 'base', numeric: true });
  return [...seen.values()].sort((a, b) => collator.compare(a, b));
}

/**
 * 解析 Windows `reg query` 字体表输出（自动拆分 `&` 复合 TTC 字体族名）。
 */
export function parseWindowsRegFontsOutput(stdout: string): readonly string[] {
  const collected: string[] = [];
  for (const line of stdout.split(/\r?\n/)) {
    const match = /^\s+(.+?)\s+REG_(?:SZ|EXPAND_SZ)\s+.+$/i.exec(line);
    const rawLabel = match?.[1];
    if (rawLabel === undefined) {
      continue;
    }
    const withoutFormat = rawLabel.replace(FORMAT_TAG_REGEX, '').trim();
    const parts = withoutFormat.split(/\s*&\s*/);
    for (const part of parts) {
      if (part.trim().length > 0) {
        collected.push(part.trim());
      }
    }
  }
  return sanitizeSystemFonts(collected);
}

/**
 * 解析 Linux / macOS `fc-list : family` 输出。
 */
export function parseFcListOutput(stdout: string): readonly string[] {
  const collected: string[] = [];
  for (const line of stdout.split(/\r?\n/)) {
    for (const part of line.split(',')) {
      const trimmed = part.trim();
      if (trimmed.length > 0) {
        collected.push(trimmed);
      }
    }
  }
  return sanitizeSystemFonts(collected);
}

function scanFontDirectories(dirs: readonly string[]): readonly string[] {
  const names: string[] = [];
  for (const dir of dirs) {
    if (!existsSync(dir)) {
      continue;
    }
    try {
      for (const entry of readdirSync(dir)) {
        const ext = extname(entry).toLowerCase();
        if (!FONT_FILE_EXTS.has(ext)) {
          continue;
        }
        const stem = basename(entry, ext).replace(/[-_]+/g, ' ').trim();
        if (stem.length > 0) {
          names.push(stem);
        }
      }
    } catch {
      // 无权限目录静默跳过
    }
  }
  return sanitizeSystemFonts(names);
}

async function queryWindowsFonts(): Promise<readonly string[]> {
  const chunks: string[] = [];
  for (const regKey of WINDOWS_FONT_REG_KEYS) {
    try {
      const { stdout } = await execFileAsync('reg', ['query', regKey], {
        timeout: 4_000,
        maxBuffer: 8 * 1024 * 1024,
        windowsHide: true,
      });
      chunks.push(stdout);
    } catch {
      // 单个注册表键不存在时继续查询另一个
    }
  }
  const parsed = parseWindowsRegFontsOutput(chunks.join('\n'));
  if (parsed.length > 0) {
    return parsed;
  }
  const winDir = process.env.WINDIR ?? 'C:\\Windows';
  return scanFontDirectories([join(winDir, 'Fonts')]);
}

async function queryFcListFonts(): Promise<readonly string[]> {
  try {
    const { stdout } = await execFileAsync('fc-list', [':', 'family'], {
      timeout: 4_000,
      maxBuffer: 8 * 1024 * 1024,
    });
    return parseFcListOutput(stdout);
  } catch {
    return [];
  }
}

/**
 * 跨平台真实枚举本机已安装字体族列表（Windows 注册表 / Linux fontconfig / macOS fc-list + Fonts 目录）。
 */
export async function enumerateSystemFonts(
  platform: NodeJS.Platform = process.platform,
): Promise<readonly string[]> {
  if (platform === 'win32') {
    const fonts = await queryWindowsFonts();
    return fonts.length > 0 ? fonts : ['Segoe UI', 'Microsoft YaHei UI', 'Consolas'];
  }

  if (platform === 'darwin') {
    const fcFonts = await queryFcListFonts();
    if (fcFonts.length > 0) {
      return fcFonts;
    }
    const home = homedir();
    const scanned = scanFontDirectories([
      '/System/Library/Fonts',
      '/System/Library/Fonts/Supplemental',
      '/Library/Fonts',
      join(home, 'Library/Fonts'),
    ]);
    return scanned.length > 0 ? scanned : ['PingFang SC', 'SF Pro Text', 'Menlo'];
  }

  const linuxFonts = await queryFcListFonts();
  if (linuxFonts.length > 0) {
    return linuxFonts;
  }
  const home = homedir();
  const scanned = scanFontDirectories([
    '/usr/share/fonts',
    '/usr/local/share/fonts',
    join(home, '.local/share/fonts'),
  ]);
  return scanned.length > 0 ? scanned : ['Noto Sans CJK SC', 'DejaVu Sans', 'Liberation Sans'];
}
