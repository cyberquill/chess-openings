import { defineConfig } from 'vitest/config';

export default defineConfig({
  base: process.env.GITHUB_ACTIONS ? '/chess-openings/' : '/',
  test: { include: ['tests/**/*.test.ts'] },
});
