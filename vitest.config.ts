import { defineConfig } from 'vitest/config';

export default defineConfig({
  resolve: {
    conditions: ['@gitreceipt/source', 'import', 'module', 'default'],
  },
  ssr: {
    resolve: {
      conditions: ['@gitreceipt/source', 'import', 'module', 'default'],
    },
  },
  test: {
    environment: 'node',
    include: ['src/**/*.test.ts'],
  },
});
