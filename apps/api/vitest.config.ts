import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    environment: 'node',
    globals: false,
    setupFiles: ['./tests/setup/prod-guard.setup.ts'],
    testTimeout: 15_000,
    hookTimeout: 15_000,
  },
});
