import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

// あしあと完全統合ビルド設定（出力先: ../apps/goshuin、SWはあしあと本体の sw.js に一本化）
export default defineConfig({
  base: './',
  plugins: [react()],
  build: {
    outDir: '../apps/goshuin',
    emptyOutDir: true
  },
  server: {
    port: 5173,
    open: true
  }
});
