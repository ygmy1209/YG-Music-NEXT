import { resolve } from 'node:path';
import tailwindcss from '@tailwindcss/vite';
import react from '@vitejs/plugin-react';
import { defineConfig } from 'electron-vite';

export default defineConfig({
  main: {
    build: {
      externalizeDeps: {
        // 将工作区 TS 源码包内联进 main 产物，原生依赖（better-sqlite3 等）保持 external
        exclude: ['@yg-music/shared', '@yg-music/core', '@yg-music/native'],
      },
      rollupOptions: {
        output: {
          format: 'es',
          entryFileNames: '[name].mjs',
        },
      },
    },
  },
  preload: {
    build: {
      externalizeDeps: {
        exclude: ['@yg-music/shared'],
      },
      rollupOptions: {
        output: {
          // sandbox: true 要求 preload 为单文件 CJS
          format: 'cjs',
          entryFileNames: '[name].cjs',
        },
      },
    },
  },
  renderer: {
    root: resolve('src/renderer'),
    server: {
      // 显式绑定 IPv4 回环地址，避免 Windows 下 localhost 解析为 IPv6 ::1 导致 Electron ERR_CONNECTION_REFUSED
      host: '127.0.0.1',
    },
    build: {
      rollupOptions: {
        input: resolve('src/renderer/index.html'),
      },
    },
    resolve: {
      alias: {
        '@renderer': resolve('src/renderer/src'),
      },
    },
    plugins: [react(), tailwindcss()],
  },
});
