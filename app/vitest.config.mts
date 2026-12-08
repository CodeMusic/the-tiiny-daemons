import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: { include: ['src/**/*.test.ts'], environment: 'node', execArgv: ['--disable-warning=ExperimentalWarning'] }, // node:sqlite's
});
