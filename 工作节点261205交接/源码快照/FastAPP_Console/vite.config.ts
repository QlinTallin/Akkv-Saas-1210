import { createReadStream, cpSync, existsSync, statSync } from 'node:fs'
import { extname, join, normalize, resolve } from 'node:path'
import { defineConfig, loadEnv, type Plugin } from 'vite'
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

const VENDOR = resolve(process.cwd(), 'vendor/webwallgl')

const MIME: Record<string, string> = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.gif': 'image/gif',
  '.webp': 'image/webp',
  '.svg': 'image/svg+xml',
  '.wasm': 'application/wasm',
  '.pkg': 'application/octet-stream',
  '.mp4': 'video/mp4',
  '.webm': 'video/webm',
}

/**
 * vendored 的 WebWallGL 运行时（`vendor/webwallgl/`，MIT）必须能通过
 * `/vendor/webwallgl/...` 被 iframe 加载：
 *   - dev：这里起一个只读静态中间件，支持 Range（场景包的 httpSource 会分段取）；
 *   - build：把整个目录原样拷进 `dist/vendor/webwallgl/`，Tauri 的 frontendDist 指 dist。
 * 用插件而不是 public/ 硬链接，是为了让 vendor 目录保持唯一事实来源（还能保留 LICENSE）。
 */
function vendorWebwallgl(): Plugin {
  return {
    name: 'vendor-webwallgl',
    configureServer(server) {
      server.middlewares.use('/vendor/webwallgl', (req, res, next) => {
        const rel = decodeURIComponent((req.url || '/').split('?')[0])
        const file = normalize(join(VENDOR, rel))
        // 目录穿越防护：解析后必须仍在 vendor 目录内
        if (!file.startsWith(VENDOR) || !existsSync(file) || !statSync(file).isFile()) {
          next()
          return
        }
        const size = statSync(file).size
        res.setHeader('Content-Type', MIME[extname(file).toLowerCase()] || 'application/octet-stream')
        res.setHeader('Accept-Ranges', 'bytes')
        res.setHeader('Cache-Control', 'no-cache')
        const range = req.headers.range
        if (range) {
          const m = /^bytes=(\d*)-(\d*)$/.exec(range)
          if (m) {
            let start = m[1] ? Number(m[1]) : 0
            let end = m[2] ? Number(m[2]) : size - 1
            if (Number.isFinite(start) && Number.isFinite(end) && start <= end && start < size) {
              end = Math.min(end, size - 1)
              res.statusCode = 206
              res.setHeader('Content-Range', `bytes ${start}-${end}/${size}`)
              res.setHeader('Content-Length', end - start + 1)
              createReadStream(file, { start, end }).pipe(res)
              return
            }
          }
        }
        res.setHeader('Content-Length', size)
        createReadStream(file).pipe(res)
      })
    },
    closeBundle() {
      if (!existsSync(VENDOR)) {
        this.warn(`vendor 目录不存在：${VENDOR}`)
        return
      }
      cpSync(VENDOR, resolve(process.cwd(), 'dist/vendor/webwallgl'), { recursive: true })
    },
  }
}

export default defineConfig(({ mode }) => {
  const env = loadEnv(mode, process.cwd(), '')
  const target = env.VITE_API_TARGET || process.env.VITE_API_TARGET || 'http://192.168.100.1:3000'

  return {
    plugins: [react(), vendorWebwallgl()],
    resolve: {
      alias: { '@': new URL('./src', import.meta.url).pathname },
    },
    server: {
      host: '0.0.0.0',
      port: 5173,
      // 工具写文件会留下 .xxx.tmpdir 临时目录，Windows 上 watcher 撞到就 EBUSY 整个退出。
      // src-tauri/target 里是 cargo 的构建产物，dev 时正在编译、文件被锁，必须一起忽略，
      // 否则 `tauri dev` 的 beforeDevCommand 会被 EBUSY 打断。
      watch: {
        ignored: ['**/*.tmp', '**/.*.tmpdir/**', '**/dist/**', '**/src-tauri/target/**', '**/src-tauri/gen/**'],
      },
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
