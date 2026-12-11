import { fileURLToPath } from 'node:url';
import { defineConfig } from 'vitest/config';

export default defineConfig({
  resolve: { alias: { '@': fileURLToPath(new URL('.', import.meta.url)) } },
  test: {
    environment: 'node',
    include: ['tests/**/*.test.{ts,js}', 'services/**/*.test.ts', 'utils/**/*.test.ts', 'core/**/*.test.ts', 'server/**/*.test.ts', 'components/**/*.test.ts'],
    // platform suites boot several embedded Postgres instances
    testTimeout: 60_000,
    hookTimeout: 180_000,
    globals: false,
  },
});
