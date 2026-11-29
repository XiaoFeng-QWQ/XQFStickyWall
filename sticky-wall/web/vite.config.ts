import { defineConfig } from 'vite'
import vue from '@vitejs/plugin-vue'

export default defineConfig({
  plugins: [vue()],
  server: {
    host: '127.0.0.1',
    port: 5173,
    watch: {
      // 编辑器和 npm 都是「写临时目录再改名」的原子写：.<file>.<pid>.<uuid>.tmpdir/
      // 监听到这些目录会在 Windows 上撞 EBUSY，直接把 dev server 干掉
      ignored: ['**/.package.json.*', '**/.*.tmpdir', '**/.*.tmpdir/**', '**/*.tmp'],
    },
    proxy: {
      '/api': { target: 'http://127.0.0.1:3000', changeOrigin: true },
      '/socket.io': { target: 'http://127.0.0.1:3000', ws: true },
    },
  },
})
