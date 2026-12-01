import { existsSync } from 'node:fs';
import { readFile, stat } from 'node:fs/promises';
import { describe, expect, it } from 'vitest';
import { ensureTmpFixtures, TMP_FIXTURES_ROOT } from './helpers/tmp-fixtures.ts';

describe('Minimal local test fixtures inside /tmp/test-fixtures', () => {
  it('generates minimal audio, video, lyrics, CUE, broken media, and config fixtures inside tmp/', async () => {
    const fixtures = await ensureTmpFixtures();

    expect(fixtures.rootDir).toBe(TMP_FIXTURES_ROOT);
    expect(existsSync(fixtures.audioWavPath)).toBe(true);
    expect(existsSync(fixtures.videoMp4Path)).toBe(true);
    expect(existsSync(fixtures.brokenMp3Path)).toBe(true);
    expect(existsSync(fixtures.standardLrcPath)).toBe(true);
    expect(existsSync(fixtures.enhancedLrcPath)).toBe(true);
    expect(existsSync(fixtures.cueSheetPath)).toBe(true);
    expect(existsSync(fixtures.validConfigPath)).toBe(true);
    expect(existsSync(fixtures.corruptedConfigPath)).toBe(true);

    const wavHeader = (await readFile(fixtures.audioWavPath)).subarray(0, 4).toString('ascii');
    expect(wavHeader).toBe('RIFF');

    const mp4Stat = await stat(fixtures.videoMp4Path);
    expect(mp4Stat.size).toBeGreaterThanOrEqual(24);

    const cueContent = await readFile(fixtures.cueSheetPath, 'utf8');
    expect(cueContent).toContain('TRACK 01 AUDIO');
    expect(cueContent).toContain('TRACK 02 AUDIO');
  });
});
