import { defineConfig } from 'vite';

export default defineConfig({
  base: './',
  resolve: {
    conditions: ['@gitreceipt/source', 'import', 'module', 'browser', 'default'],
  },
  worker: {
    format: 'es',
  },
  build: {
    outDir: 'dist',
    emptyOutDir: true,
    sourcemap: false,
    target: 'es2022',
  },
});
