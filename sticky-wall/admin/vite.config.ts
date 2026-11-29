import { defineConfig } from 'vite'
import vue from '@vitejs/plugin-vue'

export default defineConfig({
  base: '/admin/',
  plugins: [vue()],
  server: {
    host: '127.0.0.1',
    port: 5174,
    watch: {
      // 同 web：编辑器的原子写临时目录被监听会在 Windows 上撞 EBUSY
      ignored: ['**/.package.json.*', '**/.*.tmpdir', '**/.*.tmpdir/**', '**/*.tmp'],
    },
    proxy: {
      '/api': { target: 'http://127.0.0.1:3000', changeOrigin: true },
    },
  },
})
