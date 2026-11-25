import { fileURLToPath, URL } from 'node:url'
import vue from '@vitejs/plugin-vue'
import { defineConfig } from 'vite'
import { resolveApiPort } from '@livebuddy/shared'

const apiPort = resolveApiPort(process.env.LB_API_PORT, '3789')

export default defineConfig({
  plugins: [vue()],
  resolve: {
    alias: {
      '@': fileURLToPath(new URL('./src', import.meta.url)),
      // 直接使用 workspace 包源码，绕开 CJS 产物的具名导出 interop 问题
      '@livebuddy/shared': fileURLToPath(
        new URL('../../packages/shared/src/index.ts', import.meta.url)
      )
    }
  },
  server: {
    port: 5173,
    strictPort: false,
    proxy: {
      '/api': {
        target: `http://127.0.0.1:${apiPort}`,
        changeOrigin: true
      },
      '/ws': {
        target: `ws://127.0.0.1:${apiPort}`,
        ws: true
      }
    }
  },
  build: {
    outDir: 'dist',
    emptyOutDir: true
  }
})
