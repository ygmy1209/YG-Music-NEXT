import { pinyin } from 'pinyin-pro';

/**
 * 预计算跨平台一致的中文拼音排序键：
 * 将汉字转为无音调小写拼音，拼接原文小写作为稳定次序破平项，
 * 确保 SQLite 在 Windows / macOS / Linux 下均按纯正中文拼音顺序毫秒级排序。
 */
export function buildPinyinSortKey(value: string): string {
  const trimmed = value.trim();
  if (trimmed.length === 0) {
    return '';
  }
  const py = pinyin(trimmed, {
    toneType: 'none',
    type: 'string',
    nonZh: 'consecutive',
  })
    .trim()
    .toLowerCase()
    .replace(/\s+/g, ' ');
  return `${py}\u0000${trimmed.toLowerCase()}`;
}
