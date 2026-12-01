import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    clearMocks: true,
    projects: ['packages/shared', 'packages/core'],
  },
});
