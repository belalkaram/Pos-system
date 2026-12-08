import path from 'path';
import { defineConfig } from 'vitest/config';

export default defineConfig({
  resolve: { alias: { '@': path.resolve(__dirname, '.') } },
  test: {
    environment: 'node',
    include: ['tests/**/*.test.{ts,js}', 'services/**/*.test.ts', 'utils/**/*.test.ts', 'core/**/*.test.ts', 'server/**/*.test.ts'],
    // platform suites boot several embedded Postgres instances
    testTimeout: 60_000,
    hookTimeout: 180_000,
    globals: false,
  },
});
