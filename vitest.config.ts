import path from 'path';
import { defineConfig } from 'vitest/config';

export default defineConfig({
  resolve: { alias: { '@': path.resolve(__dirname, '.') } },
  test: {
    environment: 'node',
    include: ['tests/**/*.test.{ts,js}', 'services/**/*.test.ts', 'utils/**/*.test.ts', 'core/**/*.test.ts'],
    globals: false,
  },
});
