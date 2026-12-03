import { defineConfig, loadEnv } from 'vite'
import react from '@vitejs/plugin-react'

/**
 * 目录名含括号（D:\Saas(DeepSeek)），所以不用 .bin 脚本，直接 node 跑 vite。
 *
 * 开发期把 /api 代理到后端，避免浏览器 CORS 与内网 IP 混用问题：
 *   优先读 .env 里的 VITE_API_TARGET，其次读同名环境变量，
 *   默认 192.168.100.1:3000（内网网关）。
 *
 * 注意：这里必须用 loadEnv 读 .env，process.env 只认命令行传进去的变量。
 */
export default defineConfig(({ mode }) => {
  const env = loadEnv(mode, process.cwd(), '')
  const target = env.VITE_API_TARGET || process.env.VITE_API_TARGET || 'http://192.168.100.1:3000'

  return {
    plugins: [react()],
    resolve: {
      alias: { '@': new URL('./src', import.meta.url).pathname },
    },
    server: {
      host: '0.0.0.0',
      port: 5173,
      // 工具写文件会留下 .xxx.tmpdir 临时目录，Windows 上 watcher 撞到就 EBUSY 整个退出。
      // 忽略它们：一次保存不该把开发服务器搞崩。
      watch: { ignored: ['**/*.tmp', '**/.*.tmpdir/**', '**/dist/**'] },
      proxy: {
        '/api': {
          target,
          changeOrigin: true,
        },
      },
    },
    build: { outDir: 'dist', sourcemap: false },
  }
})
