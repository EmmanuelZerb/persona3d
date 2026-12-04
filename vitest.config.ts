import { defineConfig } from 'vitest/config';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

export default defineConfig({
  resolve: { alias: { '@core': resolve(fileURLToPath(new URL('.', import.meta.url)), 'src/core') } },
  test: {
    include: ['tests/unit/**/*.test.ts'],
    environment: 'node',
    coverage: { provider: 'v8', include: ['src/core/**/*.ts'], reporter: ['text', 'html'], thresholds: { lines: 80, functions: 80, statements: 80, branches: 70 } }
  }
});
